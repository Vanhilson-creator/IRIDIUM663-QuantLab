import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquareCode, Plus, Trash2, Zap } from 'lucide-react';
import { Strategy, StrategyParamDef } from '../types/quant';
import {
  parsePlainEnglishRules,
  PLAIN_RULE_EXAMPLES,
  PlainExecutionRule,
} from '../core/plainEnglishRules';

type OperandKind =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'sma'
  | 'ema'
  | 'rsi'
  | 'atr'
  | 'vwap'
  | 'bb_upper'
  | 'bb_mid'
  | 'bb_lower'
  | 'donchian_high'
  | 'donchian_low'
  | 'donchian_mid'
  | 'prev_day_high'
  | 'prev_day_low'
  | 'prev_day_close'
  | 'htf_ema'
  | 'ker'
  | 'orb_high'
  | 'orb_low'
  | 'orb_mid'
  | 'orb_range'
  | 'const';

type Comparator = '>' | '>=' | '<' | '<=' | 'cross_above' | 'cross_below';

interface OperandSpec {
  kind: OperandKind;
  period: number;
  mult: number;
  tfMin: number;
  constant: number;
}

interface RuleCondition {
  id: string;
  left: OperandSpec;
  op: Comparator;
  right: OperandSpec;
}

type StopMode = 'none' | 'atr' | 'points' | 'percent' | 'usd';
type TargetMode = 'none' | 'atr' | 'points' | 'percent' | 'r_mult' | 'usd';
type TrailMode = 'none' | 'atr' | 'points' | 'percent' | 'usd';
type BeTriggerMode = 'none' | 'r_mult' | 'atr' | 'points' | 'usd';
type PartialMode = 'r_mult' | 'atr' | 'points' | 'usd';

export interface RuleBuilderTestSummary {
  symbol: string;
  netPnl: number;
  returnPct: number;
  winRatePct: number;
  trades: number;
  maxDdPct: number;
}

export interface RuleBuilderBlueprint {
  stratName: string;
  stratDesc: string;
  stratCat: Strategy['category'];
  orbMinutes: number;
  longLogic: 'AND' | 'OR';
  longRules: RuleCondition[];
  shortLogic: 'AND' | 'OR';
  shortRules: RuleCondition[];
  longExitLogic: 'AND' | 'OR';
  longExitRules: RuleCondition[];
  shortExitLogic: 'AND' | 'OR';
  shortExitRules: RuleCondition[];
  orderQty: number;
  atrPeriod: number;
  stopMode: StopMode;
  stopVal: number;
  targetMode: TargetMode;
  targetVal: number;
  trailMode: TrailMode;
  trailVal: number;
  beMode: BeTriggerMode;
  beTrigger: number;
  beOffsetPts: number;
  usePartialTp: boolean;
  partialQty: number;
  partialMode: PartialMode;
  partialVal: number;
  partialAutoBe: boolean;
  dailyProfitUsd: number;
  dailyLossUsd: number;
  maxHoldBars: number;
  cooldownBars: number;
  maxTradesPerDay: number;
  useSession: boolean;
  sessStart: string;
  sessEnd: string;
  useEodFlat: boolean;
  eodFlatTime: string;
  plainRules: PlainExecutionRule[];
}

interface RuleBuilderProps {
  onCompileToEditor: (
    code: string,
    params: StrategyParamDef[],
    warmupBars: number,
    note: string,
    blueprint: RuleBuilderBlueprint
  ) => void;
  onCreateNewStrategy: (
    name: string,
    description: string,
    category: Strategy['category'],
    code: string,
    params: StrategyParamDef[],
    warmupBars: number,
    note: string,
    blueprint: RuleBuilderBlueprint
  ) => void;
  onTestDraft?: (code: string, params: StrategyParamDef[], warmupBars: number) => Promise<RuleBuilderTestSummary | null>;
  autoLoadOrbKey?: number;
  loadBlueprint?: Record<string, any> | null;
  loadBlueprintKey?: number;
}

const OPERAND_OPTIONS: Array<{ value: OperandKind; label: string }> = [
  { value: 'close', label: 'Close' },
  { value: 'open', label: 'Open' },
  { value: 'high', label: 'High' },
  { value: 'low', label: 'Low' },
  { value: 'ema', label: 'EMA(n)' },
  { value: 'sma', label: 'SMA(n)' },
  { value: 'rsi', label: 'RSI(n)' },
  { value: 'atr', label: 'ATR(n)' },
  { value: 'vwap', label: 'Session VWAP' },
  { value: 'bb_upper', label: 'BB Upper(n, k)' },
  { value: 'bb_mid', label: 'BB Mid(n)' },
  { value: 'bb_lower', label: 'BB Lower(n, k)' },
  { value: 'donchian_high', label: 'Donchian High(n)' },
  { value: 'donchian_low', label: 'Donchian Low(n)' },
  { value: 'donchian_mid', label: 'Donchian Mid(n)' },
  { value: 'prev_day_high', label: 'Prev Day High' },
  { value: 'prev_day_low', label: 'Prev Day Low' },
  { value: 'prev_day_close', label: 'Prev Day Close' },
  { value: 'htf_ema', label: 'HTF EMA(tf, n)' },
  { value: 'ker', label: 'KER Ratio(n)' },
  { value: 'orb_high', label: 'ORB High (ET)' },
  { value: 'orb_low', label: 'ORB Low (ET)' },
  { value: 'orb_mid', label: 'ORB Mid (ET)' },
  { value: 'orb_range', label: 'ORB Range (pts)' },
  { value: 'const', label: 'Constant Value' },
];

const OP_LABELS: Array<{ value: Comparator; label: string }> = [
  { value: '>', label: '>' },
  { value: '>=', label: '≥' },
  { value: '<', label: '<' },
  { value: '<=', label: '≤' },
  { value: 'cross_above', label: 'CROSSES ABOVE' },
  { value: 'cross_below', label: 'CROSSES BELOW' },
];

let _cid = 1;
const nextCondId = () => `cond_${_cid++}`;

const mkOp = (kind: OperandKind, period = 14, mult = 2, tfMin = 60, constant = 0): OperandSpec => ({
  kind,
  period,
  mult,
  tfMin,
  constant,
});

function operandNeedsPeriod(kind: OperandKind): boolean {
  return ['sma', 'ema', 'rsi', 'atr', 'bb_upper', 'bb_mid', 'bb_lower', 'donchian_high', 'donchian_low', 'donchian_mid', 'htf_ema', 'ker'].includes(kind);
}

function operandNeedsMult(kind: OperandKind): boolean {
  return kind === 'bb_upper' || kind === 'bb_lower';
}

function operandToExpr(op: OperandSpec): { expr: string; warmup: number } {
  const p = Math.max(2, Math.floor(op.period || 14));
  const m = Number.isFinite(op.mult) ? op.mult : 2;
  const tf = Math.max(15, Math.floor(op.tfMin || 60));
  switch (op.kind) {
    case 'close': return { expr: 'ctx.bar.close', warmup: 2 };
    case 'open': return { expr: 'ctx.bar.open', warmup: 2 };
    case 'high': return { expr: 'ctx.bar.high', warmup: 2 };
    case 'low': return { expr: 'ctx.bar.low', warmup: 2 };
    case 'sma': return { expr: `ctx.helpers.sma(${p})`, warmup: p + 2 };
    case 'ema': return { expr: `ctx.helpers.ema(${p})`, warmup: p + 5 };
    case 'rsi': return { expr: `ctx.helpers.rsi(${p})`, warmup: p + 5 };
    case 'atr': return { expr: `ctx.helpers.atr(${p})`, warmup: p + 5 };
    case 'vwap': return { expr: 'ctx.helpers.vwapSession()', warmup: 5 };
    case 'bb_upper': return { expr: `(ctx.helpers.bollinger(${p}, ${m})?.upper ?? null)`, warmup: p + 5 };
    case 'bb_mid': return { expr: `(ctx.helpers.bollinger(${p}, ${m})?.mid ?? null)`, warmup: p + 5 };
    case 'bb_lower': return { expr: `(ctx.helpers.bollinger(${p}, ${m})?.lower ?? null)`, warmup: p + 5 };
    case 'donchian_high': return { expr: `ctx.helpers.highestHigh(${p}, true)`, warmup: p + 3 };
    case 'donchian_low': return { expr: `ctx.helpers.lowestLow(${p}, true)`, warmup: p + 3 };
    case 'donchian_mid': return { expr: `ctx.helpers.donchianMid(${p}, true)`, warmup: p + 3 };
    case 'prev_day_high': return { expr: '(ctx.helpers.prevDayHighLow()?.high ?? null)', warmup: 20 };
    case 'prev_day_low': return { expr: '(ctx.helpers.prevDayHighLow()?.low ?? null)', warmup: 20 };
    case 'prev_day_close': return { expr: '(ctx.helpers.prevDayHighLow()?.close ?? null)', warmup: 20 };
    case 'htf_ema': return { expr: `(ctx.helpers.htfTrend(${tf}, ${p})?.ema ?? null)`, warmup: Math.min(180, p * 4) };
    case 'ker': return { expr: `ctx.helpers.ker(${p})`, warmup: p + 3 };
    case 'orb_high': return { expr: '(ctx.state._orbReady ? ctx.state._orbHigh : null)', warmup: 10 };
    case 'orb_low': return { expr: '(ctx.state._orbReady ? ctx.state._orbLow : null)', warmup: 10 };
    case 'orb_mid': return { expr: '(ctx.state._orbReady ? ctx.state._orbMid : null)', warmup: 10 };
    case 'orb_range': return { expr: '(ctx.state._orbReady ? ctx.state._orbRange : null)', warmup: 10 };
    case 'const': return { expr: String(Number.isFinite(op.constant) ? op.constant : 0), warmup: 0 };
  }
}

function parseHhMm(str: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(str.trim());
  if (!m) return fallback;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return hh * 60 + mm;
}

const OperandEditor: React.FC<{
  spec: OperandSpec;
  onChange: (next: OperandSpec) => void;
}> = ({ spec, onChange }) => (
  <div className="flex flex-wrap items-center gap-1">
    <select
      value={spec.kind}
      onChange={(e) => onChange({ ...spec, kind: e.target.value as OperandKind })}
      className="term-input py-0.5 text-[10.5px]"
    >
      {OPERAND_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
    {operandNeedsPeriod(spec.kind) && (
      <input
        type="number"
        min={2}
        max={200}
        value={spec.period}
        onChange={(e) => onChange({ ...spec, period: Math.max(2, Number(e.target.value)) })}
        className="term-input w-14 py-0.5 text-[10.5px]"
        title="Lookback period"
      />
    )}
    {operandNeedsMult(spec.kind) && (
      <input
        type="number"
        step={0.1}
        min={0.5}
        max={5}
        value={spec.mult}
        onChange={(e) => onChange({ ...spec, mult: Math.max(0.5, Number(e.target.value)) })}
        className="term-input w-14 py-0.5 text-[10.5px]"
        title="StdDev multiplier"
      />
    )}
    {spec.kind === 'htf_ema' && (
      <select
        value={spec.tfMin}
        onChange={(e) => onChange({ ...spec, tfMin: Number(e.target.value) })}
        className="term-input py-0.5 text-[10.5px]"
        title="Higher timeframe (completed bars only)"
      >
        <option value={60}>60m</option>
        <option value={240}>4H</option>
        <option value={1440}>1D</option>
      </select>
    )}
    {spec.kind === 'const' && (
      <input
        type="number"
        step={0.5}
        value={spec.constant}
        onChange={(e) => onChange({ ...spec, constant: Number(e.target.value) })}
        className="term-input w-20 py-0.5 text-[10.5px]"
        title="Constant number"
      />
    )}
  </div>
);

const RuleListEditor: React.FC<{
  title: string;
  accent: string;
  logic: 'AND' | 'OR';
  onLogicChange: (l: 'AND' | 'OR') => void;
  rules: RuleCondition[];
  onChange: (next: RuleCondition[]) => void;
  emptyHint: string;
}> = ({ title, accent, logic, onLogicChange, rules, onChange, emptyHint }) => (
  <div className="bg-[#05070A] border border-[#1E2631] p-2.5 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <span className={`text-[10px] font-mono font-bold uppercase ${accent}`}>{title}</span>
        {rules.length > 1 && (
          <select
            value={logic}
            onChange={(e) => onLogicChange(e.target.value as 'AND' | 'OR')}
            className="bg-[#000000] border border-[#252D39] text-[#FF9900] text-[10px] font-mono px-1.5 py-0.5 outline-none"
          >
            <option value="AND">MATCH ALL (AND)</option>
            <option value="OR">MATCH ANY (OR)</option>
          </select>
        )}
      </div>
      <button
        type="button"
        onClick={() =>
          onChange([
            ...rules,
            { id: nextCondId(), left: mkOp('close'), op: '>', right: mkOp('ema', 20) },
          ])
        }
        className="text-[10px] font-mono font-bold text-[#FF9900] hover:underline flex items-center gap-0.5"
      >
        <Plus className="w-3 h-3" /> Add Condition
      </button>
    </div>

    {rules.length === 0 ? (
      <div className="text-[10.5px] font-mono text-[#626E80] py-1">{emptyHint}</div>
    ) : (
      <div className="space-y-1.5">
        {rules.map((rule, idx) => (
          <div key={rule.id} className="flex flex-wrap items-center gap-1.5 bg-[#0A0E14] border border-[#1B222C] p-1.5">
            {idx > 0 && (
              <span className="text-[9.5px] font-mono font-bold text-[#FF9900] w-8">{logic}</span>
            )}
            <OperandEditor spec={rule.left} onChange={(left) => onChange(rules.map((r) => (r.id === rule.id ? { ...r, left } : r)))} />
            <select
              value={rule.op}
              onChange={(e) => onChange(rules.map((r) => (r.id === rule.id ? { ...r, op: e.target.value as Comparator } : r)))}
              className="bg-[#000000] border border-[#2A3442] text-[#FFCC00] text-[10px] font-mono font-bold px-1.5 py-0.5 outline-none"
            >
              {OP_LABELS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <OperandEditor spec={rule.right} onChange={(right) => onChange(rules.map((r) => (r.id === rule.id ? { ...r, right } : r)))} />
            <button
              type="button"
              onClick={() => onChange(rules.filter((r) => r.id !== rule.id))}
              className="ml-auto p-1 text-[#6C7787] hover:text-[#FF3D57]"
              title="Remove condition"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    )}
  </div>
);

export const RuleBuilder: React.FC<RuleBuilderProps> = ({
  onCompileToEditor,
  onCreateNewStrategy,
  onTestDraft,
  autoLoadOrbKey,
  loadBlueprint,
  loadBlueprintKey,
}) => {
  // 1. Strategy identity
  const [stratName, setStratName] = useState('My Custom Strategy');
  const [stratDesc, setStratDesc] = useState('');
  const [stratCat, setStratCat] = useState<Strategy['category']>('custom');
  const [orbMinutes, setOrbMinutes] = useState<number>(15);

  // 2. Entry rules (completely editable — add/remove any conditions)
  const [longLogic, setLongLogic] = useState<'AND' | 'OR'>('AND');
  const [longRules, setLongRules] = useState<RuleCondition[]>([]);
  const [shortLogic, setShortLogic] = useState<'AND' | 'OR'>('AND');
  const [shortRules, setShortRules] = useState<RuleCondition[]>([]);

  // 3. Optional signal exit rules
  const [longExitLogic, setLongExitLogic] = useState<'AND' | 'OR'>('OR');
  const [longExitRules, setLongExitRules] = useState<RuleCondition[]>([]);
  const [shortExitLogic, setShortExitLogic] = useState<'AND' | 'OR'>('OR');
  const [shortExitRules, setShortExitRules] = useState<RuleCondition[]>([]);

  // 4. Trade Management & Risk Rules
  const [orderQty, setOrderQty] = useState(1);
  const [atrPeriod, setAtrPeriod] = useState(14);
  const [stopMode, setStopMode] = useState<StopMode>('atr');
  const [stopVal, setStopVal] = useState(1.5);
  const [targetMode, setTargetMode] = useState<TargetMode>('r_mult');
  const [targetVal, setTargetVal] = useState(2.0);
  const [trailMode, setTrailMode] = useState<TrailMode>('none');
  const [trailVal, setTrailVal] = useState(2.0);
  const [beMode, setBeMode] = useState<BeTriggerMode>('none');
  const [beTrigger, setBeTrigger] = useState(1.0);
  const [beOffsetPts, setBeOffsetPts] = useState(0.25);
  const [usePartialTp, setUsePartialTp] = useState(false);
  const [partialQty, setPartialQty] = useState(1);
  const [partialMode, setPartialMode] = useState<PartialMode>('r_mult');
  const [partialVal, setPartialVal] = useState(1.0);
  const [partialAutoBe, setPartialAutoBe] = useState(true);
  const [dailyProfitUsd, setDailyProfitUsd] = useState(0);
  const [dailyLossUsd, setDailyLossUsd] = useState(0);
  const [maxHoldBars, setMaxHoldBars] = useState(0);
  const [cooldownBars, setCooldownBars] = useState(0);
  const [maxTradesPerDay, setMaxTradesPerDay] = useState(0);
  const [useSession, setUseSession] = useState(true);
  const [sessStart, setSessStart] = useState('09:30');
  const [sessEnd, setSessEnd] = useState('16:00');
  const [useEodFlat, setUseEodFlat] = useState(true);
  const [eodFlatTime, setEodFlatTime] = useState('15:45');

  // Plain-English Execution Rules
  const [plainInput, setPlainInput] = useState('');
  const [plainRules, setPlainRules] = useState<PlainExecutionRule[]>([]);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RuleBuilderTestSummary | null>(null);

  const parsedPlainRules = useMemo(() => parsePlainEnglishRules(plainRules), [plainRules]);

  const addPlainRule = useCallback((rawText?: string) => {
    const t = (rawText ?? plainInput).trim();
    if (!t) return;
    setPlainRules((prev) => [...prev, { id: nextCondId(), text: t, enabled: true }]);
    if (!rawText) setPlainInput('');
  }, [plainInput]);

  const loadOrbPreset = useCallback(() => {
    setStratName('Custom Opening Range (ORB)');
    setStratDesc('Opening Range Breakout base preset — layer any custom EMA/VWAP/RSI/KER/HTF filters below.');
    setStratCat('breakout');
    setOrbMinutes(15);
    setLongLogic('AND');
    setLongRules([{ id: nextCondId(), left: mkOp('close'), op: '>', right: mkOp('orb_high') }]);
    setShortLogic('AND');
    setShortRules([{ id: nextCondId(), left: mkOp('close'), op: '<', right: mkOp('orb_low') }]);
    setLongExitRules([]);
    setShortExitRules([]);
    setStopMode('atr');
    setStopVal(1.5);
    setTargetMode('r_mult');
    setTargetVal(2.0);
    setUseSession(true);
    setSessStart('09:30');
    setSessEnd('15:30');
    setUseEodFlat(true);
    setEodFlatTime('15:45');
    setMaxTradesPerDay(1);
    setTestResult(null);
  }, []);

  useEffect(() => {
    if (autoLoadOrbKey && autoLoadOrbKey > 0) {
      loadOrbPreset();
    }
  }, [autoLoadOrbKey, loadOrbPreset]);

  useEffect(() => {
    if (!loadBlueprintKey || !loadBlueprint) return;
    const bp = loadBlueprint as Partial<RuleBuilderBlueprint>;
    if (bp.stratName !== undefined) setStratName(bp.stratName);
    if (bp.stratDesc !== undefined) setStratDesc(bp.stratDesc);
    if (bp.stratCat !== undefined) setStratCat(bp.stratCat);
    if (bp.orbMinutes !== undefined) setOrbMinutes(bp.orbMinutes);
    if (bp.longLogic) setLongLogic(bp.longLogic);
    if (Array.isArray(bp.longRules)) setLongRules(bp.longRules);
    if (bp.shortLogic) setShortLogic(bp.shortLogic);
    if (Array.isArray(bp.shortRules)) setShortRules(bp.shortRules);
    if (bp.longExitLogic) setLongExitLogic(bp.longExitLogic);
    if (Array.isArray(bp.longExitRules)) setLongExitRules(bp.longExitRules);
    if (bp.shortExitLogic) setShortExitLogic(bp.shortExitLogic);
    if (Array.isArray(bp.shortExitRules)) setShortExitRules(bp.shortExitRules);
    if (bp.orderQty !== undefined) setOrderQty(bp.orderQty);
    if (bp.atrPeriod !== undefined) setAtrPeriod(bp.atrPeriod);
    if (bp.stopMode) setStopMode(bp.stopMode);
    if (bp.stopVal !== undefined) setStopVal(bp.stopVal);
    if (bp.targetMode) setTargetMode(bp.targetMode);
    if (bp.targetVal !== undefined) setTargetVal(bp.targetVal);
    if (bp.trailMode) setTrailMode(bp.trailMode);
    if (bp.trailVal !== undefined) setTrailVal(bp.trailVal);
    if (bp.beMode) setBeMode(bp.beMode);
    if (bp.beTrigger !== undefined) setBeTrigger(bp.beTrigger);
    if (bp.beOffsetPts !== undefined) setBeOffsetPts(bp.beOffsetPts);
    if (bp.usePartialTp !== undefined) setUsePartialTp(bp.usePartialTp);
    if (bp.partialQty !== undefined) setPartialQty(bp.partialQty);
    if (bp.partialMode) setPartialMode(bp.partialMode);
    if (bp.partialVal !== undefined) setPartialVal(bp.partialVal);
    if (bp.partialAutoBe !== undefined) setPartialAutoBe(bp.partialAutoBe);
    if (bp.dailyProfitUsd !== undefined) setDailyProfitUsd(bp.dailyProfitUsd);
    if (bp.dailyLossUsd !== undefined) setDailyLossUsd(bp.dailyLossUsd);
    if (bp.maxHoldBars !== undefined) setMaxHoldBars(bp.maxHoldBars);
    if (bp.cooldownBars !== undefined) setCooldownBars(bp.cooldownBars);
    if (bp.maxTradesPerDay !== undefined) setMaxTradesPerDay(bp.maxTradesPerDay);
    if (bp.useSession !== undefined) setUseSession(bp.useSession);
    if (bp.sessStart !== undefined) setSessStart(bp.sessStart);
    if (bp.sessEnd !== undefined) setSessEnd(bp.sessEnd);
    if (bp.useEodFlat !== undefined) setUseEodFlat(bp.useEodFlat);
    if (bp.eodFlatTime !== undefined) setEodFlatTime(bp.eodFlatTime);
    if (Array.isArray(bp.plainRules)) setPlainRules(bp.plainRules);
    setTestResult(null);
  }, [loadBlueprintKey, loadBlueprint]);

  const buildBlueprint = useCallback((): RuleBuilderBlueprint => ({
    stratName,
    stratDesc,
    stratCat,
    orbMinutes,
    longLogic,
    longRules,
    shortLogic,
    shortRules,
    longExitLogic,
    longExitRules,
    shortExitLogic,
    shortExitRules,
    orderQty,
    atrPeriod,
    stopMode,
    stopVal,
    targetMode,
    targetVal,
    trailMode,
    trailVal,
    beMode,
    beTrigger,
    beOffsetPts,
    usePartialTp,
    partialQty,
    partialMode,
    partialVal,
    partialAutoBe,
    dailyProfitUsd,
    dailyLossUsd,
    maxHoldBars,
    cooldownBars,
    maxTradesPerDay,
    useSession,
    sessStart,
    sessEnd,
    useEodFlat,
    eodFlatTime,
    plainRules,
  }), [
    stratName, stratDesc, stratCat, orbMinutes, longLogic, longRules, shortLogic, shortRules,
    longExitLogic, longExitRules, shortExitLogic, shortExitRules, orderQty, atrPeriod,
    stopMode, stopVal, targetMode, targetVal, trailMode, trailVal, beMode, beTrigger, beOffsetPts,
    usePartialTp, partialQty, partialMode, partialVal, partialAutoBe, dailyProfitUsd, dailyLossUsd,
    maxHoldBars, cooldownBars, maxTradesPerDay, useSession, sessStart, sessEnd, useEodFlat, eodFlatTime,
    plainRules,
  ]);

  const generated = useMemo(() => {
    const varDecls: string[] = [];
    const nullChecks: string[] = [];
    const prevUpdates: string[] = [];
    let maxWarmup = atrPeriod + 5;
    let varIdx = 0;

    const compileRules = (rules: RuleCondition[], logic: 'AND' | 'OR'): string => {
      if (rules.length === 0) return 'false';
      const parts: string[] = [];
      for (const r of rules) {
        const l = operandToExpr(r.left);
        const rt = operandToExpr(r.right);
        maxWarmup = Math.max(maxWarmup, l.warmup, rt.warmup);
        const lv = `v${varIdx++}`;
        const rv = `v${varIdx++}`;
        varDecls.push(`const ${lv} = ${l.expr};`);
        varDecls.push(`const ${rv} = ${rt.expr};`);
        nullChecks.push(`${lv} !== null && ${rv} !== null`);
        if (r.op === 'cross_above' || r.op === 'cross_below') {
          const pl = `prev_${lv}`;
          const pr = `prev_${rv}`;
          varDecls.push(`const ${pl} = ctx.state.${pl};`);
          varDecls.push(`const ${pr} = ctx.state.${pr};`);
          prevUpdates.push(`if (${lv} !== null) ctx.state.${pl} = ${lv};`);
          prevUpdates.push(`if (${rv} !== null) ctx.state.${pr} = ${rv};`);
          const cmp =
            r.op === 'cross_above'
              ? `(${pl} !== undefined && ${pr} !== undefined && ${pl} !== null && ${pr} !== null && ${pl} <= ${pr} && ${lv} > ${rv})`
              : `(${pl} !== undefined && ${pr} !== undefined && ${pl} !== null && ${pr} !== null && ${pl} >= ${pr} && ${lv} < ${rv})`;
          parts.push(cmp);
        } else {
          parts.push(`(${lv} ${r.op} ${rv})`);
        }
      }
      return parts.length === 1 ? parts[0] : `(${parts.join(logic === 'AND' ? ' && ' : ' || ')})`;
    };

    const longEntryExpr = compileRules(longRules, longLogic);
    const shortEntryExpr = compileRules(shortRules, shortLogic);
    const longExitExpr = compileRules(longExitRules, longExitLogic);
    const shortExitExpr = compileRules(shortExitRules, shortExitLogic);

    const activePlain = parsedPlainRules.filter((r) => r.enabled && r.parsed);
    const delayRule = activePlain.find((r) => r.entryDelay && r.entryDelay.candles > 0)?.entryDelay || null;
    const cancelReenter = activePlain.some((r) => r.entryDelay?.cancelIfReenter);
    const plainUsdTp = activePlain.find((r) => r.usdTargetOverride !== undefined)?.usdTargetOverride;
    const plainUsdSl = activePlain.find((r) => r.usdStopOverride !== undefined)?.usdStopOverride;
    const plainUsdBe = activePlain.find((r) => r.usdBeTriggerOverride !== undefined)?.usdBeTriggerOverride;
    const effDailyProfit = [dailyProfitUsd,
      ...activePlain.map((r) => r.dailyProfitUsd ?? 0)].reduce((a, b) => Math.max(a, b), -Infinity);
    const effDailyLoss = [dailyLossUsd,
      ...activePlain.map((r) => r.dailyLossUsd ?? 0)].reduce((a, b) => Math.max(a, b), -Infinity);
    const effMaxLossesDay = activePlain.find((r) => r.maxLossesPerDay !== undefined)?.maxLossesPerDay ?? 0;
    const effMaxTradesDay = activePlain.find((r) => r.maxTradesPerDay !== undefined)?.maxTradesPerDay ?? maxTradesPerDay;
    const effMaxHold = maxHoldBars > 0 ? maxHoldBars : (activePlain.find((r) => r.maxHoldCandles !== undefined)?.maxHoldCandles ?? 0);
    const skipFirstMin = activePlain.find((r) => r.skipFirstMinutes !== undefined)?.skipFirstMinutes ?? 0;
    const plainNoAfter = activePlain.find((r) => r.noNewEntriesAfterMin !== undefined)?.noNewEntriesAfterMin;
    const plainNoBefore = activePlain.find((r) => r.noNewEntriesBeforeMin !== undefined)?.noNewEntriesBeforeMin;
    const plainEodMin = activePlain.find((r) => r.eodFlatAtMin !== undefined)?.eodFlatAtMin;
    const entryGuards = activePlain.map((r) => r.entryGuardJs).filter((x): x is string => Boolean(x));
    const longGuards = activePlain.map((r) => r.longGuardJs).filter((x): x is string => Boolean(x));
    const shortGuards = activePlain.map((r) => r.shortGuardJs).filter((x): x is string => Boolean(x));
    const exitSnippets = activePlain.map((r) => r.exitSnippetJs).filter((x): x is string => Boolean(x));

    const effStopMode: StopMode = plainUsdSl !== undefined ? 'usd' : stopMode;
    const effStopVal = plainUsdSl !== undefined ? plainUsdSl : stopVal;
    const effTargetMode: TargetMode = plainUsdTp !== undefined ? 'usd' : targetMode;
    const effTargetVal = plainUsdTp !== undefined ? plainUsdTp : targetVal;
    const effBeMode: BeTriggerMode = plainUsdBe !== undefined ? 'usd' : beMode;
    const effBeTrigger = plainUsdBe !== undefined ? plainUsdBe : beTrigger;

    const params: StrategyParamDef[] = [
      { key: 'qty', label: 'Order Qty', type: 'integer', defaultValue: orderQty, min: 1, max: 20, step: 1, description: 'Entry contract quantity.' },
      { key: 'atrLen', label: 'ATR Period', type: 'integer', defaultValue: atrPeriod, min: 5, max: 50, step: 1, description: 'ATR period for stops/targets.' },
    ];
    if (effStopMode !== 'none') {
      params.push({
        key: 'stopVal',
        label: effStopMode === 'usd' ? 'Stop (USD $)' : `Stop (${effStopMode})`,
        type: 'number',
        defaultValue: effStopVal,
        min: effStopMode === 'usd' ? 5 : 0.1,
        max: effStopMode === 'usd' ? 50000 : 500,
        step: effStopMode === 'usd' ? 25 : effStopMode === 'atr' ? 0.25 : 0.5,
        description: effStopMode === 'usd' ? 'Stop-loss in USD ($), auto-converted via pointValue × qty.' : 'Protective stop parameter.',
      });
    }
    if (effTargetMode !== 'none') {
      params.push({
        key: 'targetVal',
        label: effTargetMode === 'usd' ? 'Target (USD $)' : `Target (${effTargetMode})`,
        type: 'number',
        defaultValue: effTargetVal,
        min: effTargetMode === 'usd' ? 5 : 0.1,
        max: effTargetMode === 'usd' ? 100000 : 1000,
        step: effTargetMode === 'usd' ? 25 : effTargetMode === 'atr' || effTargetMode === 'r_mult' ? 0.25 : 0.5,
        description: effTargetMode === 'usd' ? 'Take-profit in USD ($), auto-converted via pointValue × qty.' : 'Take-profit parameter.',
      });
    }
    if (trailMode !== 'none') {
      params.push({
        key: 'trailVal',
        label: trailMode === 'usd' ? 'Trail (USD $)' : `Trail (${trailMode})`,
        type: 'number',
        defaultValue: trailVal,
        min: trailMode === 'usd' ? 5 : 0.25,
        max: trailMode === 'usd' ? 50000 : 500,
        step: trailMode === 'usd' ? 25 : trailMode === 'atr' ? 0.25 : 0.5,
        description: trailMode === 'usd' ? 'Trailing stop distance in USD ($).' : 'Trailing stop distance.',
      });
    }
    if (effBeMode !== 'none') {
      params.push({
        key: 'beTrigger',
        label: effBeMode === 'usd' ? 'BE Trigger (USD $)' : `BE Trigger (${effBeMode})`,
        type: 'number',
        defaultValue: effBeTrigger,
        min: effBeMode === 'usd' ? 5 : 0.25,
        max: effBeMode === 'usd' ? 50000 : 50,
        step: effBeMode === 'usd' ? 25 : 0.25,
        description: effBeMode === 'usd' ? 'Open profit in USD ($) to move stop to break-even.' : 'Profit threshold to move stop to break-even.',
      });
    }

    const baseStartMin = parseHhMm(sessStart, 9 * 60 + 30);
    const startMin = Math.max(
      useSession ? baseStartMin : 0,
      skipFirstMin > 0 ? 570 + skipFirstMin : 0,
      plainNoBefore ?? 0
    );
    const endMin = Math.min(
      useSession ? parseHhMm(sessEnd, 16 * 60) : 1440,
      plainNoAfter ?? 1440
    );
    const eodMin = plainEodMin !== undefined ? plainEodMin : parseHhMm(eodFlatTime, 15 * 60 + 45);
    const effUseSession = useSession || skipFirstMin > 0 || plainNoAfter !== undefined || plainNoBefore !== undefined;
    const effUseEodFlat = useEodFlat || plainEodMin !== undefined;

    const stopCalc = (isLong: boolean) => {
      if (effStopMode === 'none') return 'undefined';
      if (effStopMode === 'atr') return isLong ? 'bar.close - atrVal * stopVal' : 'bar.close + atrVal * stopVal';
      if (effStopMode === 'points') return isLong ? 'bar.close - stopVal' : 'bar.close + stopVal';
      if (effStopMode === 'usd') return isLong ? 'bar.close - (stopVal / (ptVal * qty))' : 'bar.close + (stopVal / (ptVal * qty))';
      return isLong ? 'bar.close * (1 - stopVal / 100)' : 'bar.close * (1 + stopVal / 100)';
    };

    const targetCalc = (isLong: boolean) => {
      if (effTargetMode === 'none') return 'undefined';
      if (effTargetMode === 'atr') return isLong ? 'bar.close + atrVal * targetVal' : 'bar.close - atrVal * targetVal';
      if (effTargetMode === 'points') return isLong ? 'bar.close + targetVal' : 'bar.close - targetVal';
      if (effTargetMode === 'usd') return isLong ? 'bar.close + (targetVal / (ptVal * qty))' : 'bar.close - (targetVal / (ptVal * qty))';
      if (effTargetMode === 'percent') return isLong ? 'bar.close * (1 + targetVal / 100)' : 'bar.close * (1 - targetVal / 100)';
      // r_mult
      return effStopMode === 'none'
        ? (isLong ? 'bar.close + atrVal * targetVal' : 'bar.close - atrVal * targetVal')
        : (isLong ? 'bar.close + Math.abs(bar.close - sl) * targetVal' : 'bar.close - Math.abs(sl - bar.close) * targetVal');
    };

    const trailDistExpr =
      trailMode === 'atr'
        ? 'atrVal * trailVal'
        : trailMode === 'points'
        ? 'trailVal'
        : trailMode === 'usd'
        ? '(trailVal / (ptVal * Math.max(1, Math.abs(pos))))'
        : trailMode === 'percent'
        ? 'bar.close * (trailVal / 100)'
        : '0';

    const beTrigExpr =
      effBeMode === 'r_mult'
        ? '(ctx.state.entryRisk || atrVal) * beTrigger'
        : effBeMode === 'atr'
        ? 'atrVal * beTrigger'
        : effBeMode === 'points'
        ? 'beTrigger'
        : effBeMode === 'usd'
        ? '(beTrigger / (ptVal * Math.max(1, Math.abs(pos))))'
        : 'Infinity';

    const tp1ThreshExpr =
      partialMode === 'r_mult'
        ? `(ctx.state.entryRisk || atrVal) * ${partialVal}`
        : partialMode === 'atr'
        ? `atrVal * ${partialVal}`
        : partialMode === 'usd'
        ? `(${partialVal} / (ptVal * Math.max(1, Math.abs(pos))))`
        : `${partialVal}`;

    const delayWaitBars = delayRule ? (delayRule.phase === 'open' ? Math.max(0, delayRule.candles - 1) : delayRule.candles) : 0;
    const delayComment = delayRule
      ? `// Plain-English Delay: ${delayRule.candles}th candle ${delayRule.phase.toUpperCase()} after signal (wait ${delayWaitBars} bar${delayWaitBars === 1 ? '' : 's'})`
      : '';

    const code = `// Custom Strategy: ${stratName.trim() || 'Untitled'}
// Built from scratch in IRIDIUM663 Custom Rule & Trade Management Builder
// Zero look-ahead bias · Engine Contract: ctx.positionQty, action: 'buy'|'sell'|'flat'
const bar = ctx.bar;
const pos = ctx.positionQty;
const et = ctx.helpers.etHourMinute(bar.timestampUtc);
const mins = et.hour * 60 + et.minute;

// Track leak-free ET Opening Range (09:30 ET + ${orbMinutes}m)
const orbEndMin = 570 + ${Math.max(5, Math.min(120, Math.floor(orbMinutes)))};
if (ctx.state._orbDay !== et.dateKey) {
  ctx.state._orbDay = et.dateKey;
  ctx.state._orbHigh = null;
  ctx.state._orbLow = null;
  ctx.state._orbMid = null;
  ctx.state._orbRange = null;
  ctx.state._orbReady = false;
}
if (mins >= 570 && mins < orbEndMin) {
  ctx.state._orbHigh = ctx.state._orbHigh === null ? bar.high : Math.max(ctx.state._orbHigh, bar.high);
  ctx.state._orbLow = ctx.state._orbLow === null ? bar.low : Math.min(ctx.state._orbLow, bar.low);
} else if (mins >= orbEndMin && ctx.state._orbHigh !== null && ctx.state._orbLow !== null) {
  ctx.state._orbReady = true;
  ctx.state._orbMid = (ctx.state._orbHigh + ctx.state._orbLow) / 2;
  ctx.state._orbRange = ctx.state._orbHigh - ctx.state._orbLow;
}

const qty = Math.max(1, Math.floor(Number(ctx.params.qty ?? ${orderQty})));
const ptVal = Math.max(0.01, Number(ctx.pointValue ?? 5)); // $/point from active instrument
const atrLen = Math.max(2, Math.floor(Number(ctx.params.atrLen ?? ${atrPeriod})));
const stopVal = Number(ctx.params.stopVal ?? ${effStopVal});
const targetVal = Number(ctx.params.targetVal ?? ${effTargetVal});
const trailVal = Number(ctx.params.trailVal ?? ${trailVal});
const beTrigger = Number(ctx.params.beTrigger ?? ${effBeTrigger});

const atrVal = ctx.helpers.atr(atrLen);
if (atrVal === null || atrVal <= 0) return null;

// Track per-day equity baseline & daily losses
if (ctx.state._eqDay !== et.dateKey) {
  ctx.state._eqDay = et.dateKey;
  ctx.state._dayStartEq = ctx.equity;
  ctx.state._dayLosses = 0;
  ctx.state._pendDir = null;
  ctx.state._pendBarIdx = null;
}

// Track exit cooldown, losses & position entry bar
if (pos === 0 && ctx.state.wasInPos) {
  if (ctx.equity < (ctx.state._entryEq ?? ctx.equity)) {
    ctx.state._dayLosses = (ctx.state._dayLosses ?? 0) + 1;
  }
  ctx.state.wasInPos = false;
  ctx.state.lastExitIdx = ctx.barIndex;
  ctx.state.entryBarIdx = null;
  ctx.state.peakPx = null;
  ctx.state.beActive = false;
  ctx.state.tp1Hit = false;
}
if (pos !== 0 && !ctx.state.wasInPos) {
  ctx.state.wasInPos = true;
  ctx.state.entryBarIdx = ctx.barIndex;
  ctx.state._entryEq = ctx.equity;
  ctx.state.peakPx = bar.close;
  ctx.state.beActive = false;
  ctx.state.tp1Hit = false;
  ctx.state._pendDir = null;
  ctx.state._pendBarIdx = null;
}

// Compute user-defined indicators/operands
${varDecls.join('\n') || '// No custom conditions added yet'}
${prevUpdates.join('\n')}
${nullChecks.length > 0 ? `if (!(${nullChecks.join(' && ')})) return null;` : ''}

// === TRADE MANAGEMENT (runs whenever a position is open) ===
if (pos !== 0) {
  const isLong = pos > 0;
  const entryPx = ctx.avgEntryPrice || bar.close;
  const heldBars = ctx.state.entryBarIdx !== null && ctx.state.entryBarIdx !== undefined ? ctx.barIndex - ctx.state.entryBarIdx : 0;
  if (isLong) ctx.state.peakPx = Math.max(ctx.state.peakPx ?? bar.high, bar.high);
  else ctx.state.peakPx = Math.min(ctx.state.peakPx ?? bar.low, bar.low);

${effUseEodFlat ? `  if (mins >= ${eodMin}) {\n    return { action: 'flat', tag: 'EOD_FLAT', reason: 'EOD flatten' };\n  }` : ''}
${effMaxHold > 0 ? `  if (heldBars >= ${effMaxHold}) {\n    return { action: 'flat', tag: 'TIME_STOP', reason: 'Max hold ${effMaxHold} candles reached' };\n  }` : ''}
${usePartialTp ? `  const tp1Move = isLong ? (bar.close - entryPx) : (entryPx - bar.close);
  const tp1Thresh = ${tp1ThreshExpr};
  if (!ctx.state.tp1Hit && Math.abs(pos) > 1 && tp1Move >= tp1Thresh) {
    ctx.state.tp1Hit = true;
    ${partialAutoBe ? 'ctx.state.beActive = true;' : ''}
    const closeQty = Math.min(Math.abs(pos) - 1, Math.max(1, ${Math.floor(partialQty)}));
    return { action: 'partial_exit', quantity: closeQty, tag: 'TP1_SCALE_OUT', reason: 'Scaled out ' + closeQty + ' ct at TP1 (' + tp1Thresh.toFixed(2) + ' pts)' };
  }` : ''}
${effBeMode !== 'none' || (usePartialTp && partialAutoBe) ? `  const favMove = isLong ? (ctx.state.peakPx - entryPx) : (entryPx - ctx.state.peakPx);
  ${effBeMode !== 'none' ? `if (!ctx.state.beActive && favMove >= (${beTrigExpr})) {\n    ctx.state.beActive = true;\n  }` : ''}
  if (ctx.state.beActive) {
    const beStop = isLong ? entryPx + ${beOffsetPts} : entryPx - ${beOffsetPts};
    if ((isLong && bar.close <= beStop) || (!isLong && bar.close >= beStop)) {
      return { action: 'flat', tag: 'BE_STOP', reason: 'Break-even stop hit' };
    }
  }` : ''}
${trailMode !== 'none' ? `  const trailDist = ${trailDistExpr};
  const trailStop = isLong ? ctx.state.peakPx - trailDist : ctx.state.peakPx + trailDist;
  if ((isLong && bar.close <= trailStop) || (!isLong && bar.close >= trailStop)) {
    return { action: 'flat', tag: 'TRAIL_STOP', reason: 'Trailing stop hit @ ' + trailStop.toFixed(2) };
  }` : ''}
${exitSnippets.map((s) => `  ${s}`).join('\n')}
${longExitRules.length > 0 ? `  if (isLong && ${longExitExpr}) {\n    return { action: 'flat', tag: 'EXIT_LONG', reason: 'Custom LONG exit rule triggered' };\n  }` : ''}
${shortExitRules.length > 0 ? `  if (!isLong && ${shortExitExpr}) {\n    return { action: 'flat', tag: 'EXIT_SHORT', reason: 'Custom SHORT exit rule triggered' };\n  }` : ''}
  return null;
}

// === ENTRY FILTERS & DAILY MONEY GUARDS ===
${effUseSession ? `if (mins < ${startMin} || mins >= ${endMin}) return null;` : ''}
${cooldownBars > 0 ? `if (ctx.state.lastExitIdx !== undefined && ctx.barIndex - ctx.state.lastExitIdx < ${cooldownBars}) return null;` : ''}
${effMaxTradesDay > 0 ? `if (ctx.dayTradeCount >= ${effMaxTradesDay}) return null;` : ''}
${effMaxLossesDay > 0 ? `if ((ctx.state._dayLosses ?? 0) >= ${effMaxLossesDay}) return null;` : ''}
${effDailyProfit > 0 ? `if (ctx.equity - (ctx.state._dayStartEq ?? ctx.equity) >= ${effDailyProfit}) return null;` : ''}
${effDailyLoss > 0 ? `if ((ctx.state._dayStartEq ?? ctx.equity) - ctx.equity >= ${effDailyLoss}) return null;` : ''}
${entryGuards.map((g) => `if (!(${g})) return null;`).join('\n')}

const rawLong = ${longEntryExpr}${longGuards.length > 0 ? ` && (${longGuards.join(' && ')})` : ''};
const rawShort = ${shortEntryExpr}${shortGuards.length > 0 ? ` && (${shortGuards.join(' && ')})` : ''};

const emitLong = () => {
  const sl = ${stopCalc(true)};
  const tp = ${targetCalc(true)};
  ctx.state.entryRisk = sl !== undefined ? Math.abs(bar.close - sl) : atrVal;
  return {
    action: 'buy',
    quantity: qty,
    orderType: 'market',
    stopLossPrice: sl,
    takeProfitPrice: tp,
    tag: 'CUSTOM_LONG',
    reason: 'Custom LONG entry matched'
  };
};

const emitShort = () => {
  const sl = ${stopCalc(false)};
  const tp = ${targetCalc(false)};
  ctx.state.entryRisk = sl !== undefined ? Math.abs(sl - bar.close) : atrVal;
  return {
    action: 'sell',
    quantity: qty,
    orderType: 'market',
    stopLossPrice: sl,
    takeProfitPrice: tp,
    tag: 'CUSTOM_SHORT',
    reason: 'Custom SHORT entry matched'
  };
};

${delayRule ? `${delayComment}
if (ctx.state._pendDir) {
  ${cancelReenter ? `if (ctx.state._orbReady && ((ctx.state._pendDir === 'long' && bar.close <= ctx.state._orbHigh) || (ctx.state._pendDir === 'short' && bar.close >= ctx.state._orbLow))) { ctx.state._pendDir = null; ctx.state._pendBarIdx = null; return null; }` : ''}
  if (ctx.barIndex - ctx.state._pendBarIdx >= ${delayWaitBars}) {
    const dir = ctx.state._pendDir;
    ctx.state._pendDir = null;
    ctx.state._pendBarIdx = null;
    return dir === 'long' ? emitLong() : emitShort();
  }
  return null;
}
if (rawLong) {
  ${delayWaitBars === 0 ? `return emitLong();` : `ctx.state._pendDir = 'long';\n  ctx.state._pendBarIdx = ctx.barIndex;\n  return null;`}
}
if (rawShort) {
  ${delayWaitBars === 0 ? `return emitShort();` : `ctx.state._pendDir = 'short';\n  ctx.state._pendBarIdx = ctx.barIndex;\n  return null;`}
}` : `// === CUSTOM ENTRY SIGNALS ===
if (rawLong) return emitLong();
if (rawShort) return emitShort();`}

return null;`;

    return {
      code,
      params,
      warmup: Math.min(200, maxWarmup),
      ruleCount: longRules.length + shortRules.length + longExitRules.length + shortExitRules.length + activePlain.length,
    };
  }, [
    stratName,
    longRules,
    longLogic,
    shortRules,
    shortLogic,
    longExitRules,
    longExitLogic,
    shortExitRules,
    shortExitLogic,
    orderQty,
    atrPeriod,
    stopMode,
    stopVal,
    targetMode,
    targetVal,
    trailMode,
    trailVal,
    beMode,
    beTrigger,
    beOffsetPts,
    usePartialTp,
    partialQty,
    partialMode,
    partialVal,
    partialAutoBe,
    maxHoldBars,
    cooldownBars,
    maxTradesPerDay,
    useSession,
    sessStart,
    sessEnd,
    useEodFlat,
    eodFlatTime,
    orbMinutes,
    parsedPlainRules,
    dailyProfitUsd,
    dailyLossUsd,
  ]);

  const handleRunTest = async () => {
    if (!onTestDraft) return;
    setTesting(true);
    try {
      const res = await onTestDraft(generated.code, generated.params, generated.warmup);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="term-pane">
      <div className="term-pane-head flex-wrap gap-2">
        <span className="term-pane-title">
          <span className="ir-code">[BUILD]</span> FROM-SCRATCH CUSTOM STRATEGY &amp; TRADE MANAGEMENT BUILDER
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 mr-1">
            <select
              value={orbMinutes}
              onChange={(e) => setOrbMinutes(Number(e.target.value))}
              className="term-input py-0.5 text-[10px]"
              title="Opening Range window length from 09:30 ET"
            >
              <option value={15}>ORB 15m</option>
              <option value={30}>ORB 30m</option>
              <option value={45}>ORB 45m</option>
              <option value={60}>ORB 60m</option>
            </select>
            <button
              type="button"
              onClick={loadOrbPreset}
              className="term-btn-secondary py-0.5 px-2 border-[#FF9900]/60 text-[#FF9900] text-[10px] font-bold"
              title="Load Opening Range Breakout base rules so you can add your own filters & exits"
            >
              [LOAD ORB BASE]
            </button>
          </div>
          {onTestDraft && (
            <button
              type="button"
              disabled={testing}
              onClick={handleRunTest}
              className="term-btn-secondary py-0.5 px-2.5 flex items-center gap-1 text-[#00E676] border-[#00E676]/40"
            >
              <Zap className="w-3 h-3" /> {testing ? 'TESTING...' : 'TEST RULES'}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onCompileToEditor(
                generated.code,
                generated.params,
                generated.warmup,
                `Custom builder: ${generated.ruleCount} rules, stop=${stopMode}, trail=${trailMode}`,
                buildBlueprint()
              )
            }
            className="term-btn-secondary py-0.5 px-2.5"
          >
            LOAD INTO CURRENT IDE
          </button>
          <button
            type="button"
            onClick={() =>
              onCreateNewStrategy(
                stratName.trim() || 'My Custom Strategy',
                stratDesc.trim() || 'User-authored custom strategy built from scratch.',
                stratCat,
                generated.code,
                generated.params,
                generated.warmup,
                `Created from scratch (${generated.ruleCount} rules).`,
                buildBlueprint()
              )
            }
            className="ir-go py-1 px-3"
          >
            CREATE &amp; SAVE STRATEGY &lt;GO&gt;
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3 bg-[#020407]">
        {/* Section 1: Identity */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[9.5px] font-mono text-[#6EA8FE] uppercase mb-1">Strategy Name</label>
            <input value={stratName} onChange={(e) => setStratName(e.target.value)} className="term-input w-full" placeholder="e.g. My VWAP Breakout" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[9.5px] font-mono text-[#6EA8FE] uppercase mb-1">Description / Edge Hypothesis</label>
            <input value={stratDesc} onChange={(e) => setStratDesc(e.target.value)} className="term-input w-full" placeholder="Describe your own entry & trade management logic..." />
          </div>
          <div>
            <label className="block text-[9.5px] font-mono text-[#6EA8FE] uppercase mb-1">Category</label>
            <select value={stratCat} onChange={(e) => setStratCat(e.target.value as Strategy['category'])} className="term-input w-full">
              <option value="custom">Custom</option>
              <option value="breakout">Breakout</option>
              <option value="trend">Trend</option>
              <option value="mean_reversion">Mean Reversion</option>
              <option value="volatility">Volatility</option>
            </select>
          </div>
        </div>

        {/* Section 2: Custom Entry Rules */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <RuleListEditor
            title="1A. Long Entry Conditions"
            accent="text-[#00E676]"
            logic={longLogic}
            onLogicChange={setLongLogic}
            rules={longRules}
            onChange={setLongRules}
            emptyHint="No LONG entry rules yet. Click '+ Add Condition' to define your own long trigger."
          />
          <RuleListEditor
            title="1B. Short Entry Conditions"
            accent="text-[#FF3D57]"
            logic={shortLogic}
            onLogicChange={setShortLogic}
            rules={shortRules}
            onChange={setShortRules}
            emptyHint="No SHORT entry rules yet. Leave empty for Long-Only, or add your own short trigger."
          />
        </div>

        {/* Section 3: Custom Signal Exit Rules */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <RuleListEditor
            title="2A. Custom Long Exit Signal (Optional)"
            accent="text-[#FF9900]"
            logic={longExitLogic}
            onLogicChange={setLongExitLogic}
            rules={longExitRules}
            onChange={setLongExitRules}
            emptyHint="Optional: exit LONG early when custom indicator condition hits."
          />
          <RuleListEditor
            title="2B. Custom Short Exit Signal (Optional)"
            accent="text-[#FF9900]"
            logic={shortExitLogic}
            onLogicChange={setShortExitLogic}
            rules={shortExitRules}
            onChange={setShortExitRules}
            emptyHint="Optional: exit SHORT early when custom indicator condition hits."
          />
        </div>

        {/* Section 3: Plain-English Execution Rules */}
        <div className="bg-[#05070A] border border-[#FF9900]/45 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-[#FF9900] uppercase">
              <MessageSquareCode className="w-3.5 h-3.5" />
              3. Plain-English Execution Rules (Optional)
            </div>
            <span className="text-[9.5px] font-mono text-[#8E99A8]">
              {parsedPlainRules.filter((r) => r.enabled && r.parsed).length} active · deterministic compiler (no look-ahead)
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <input
              value={plainInput}
              onChange={(e) => setPlainInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addPlainRule();
                }
              }}
              className="term-input flex-1 min-w-[260px] text-[11.5px]"
              placeholder='e.g. "Open trade at the 3rd candle open after the breakout" or "Take profit at $400 and stop loss at $200"'
            />
            <button
              type="button"
              onClick={() => addPlainRule()}
              className="ir-go px-3 py-1 text-[10.5px] flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> ADD RULE
            </button>
          </div>

          <div className="flex flex-wrap gap-1 font-mono text-[9.5px]">
            <span className="text-[#626E80] py-0.5 mr-0.5">TRY:</span>
            {PLAIN_RULE_EXAMPLES.slice(0, 8).map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => addPlainRule(ex)}
                className="px-1.5 py-0.5 bg-[#0A0E14] border border-[#252D39] text-[#A1AAB7] hover:text-[#FF9900] hover:border-[#FF9900]/60 transition-colors"
              >
                + {ex}
              </button>
            ))}
          </div>

          {parsedPlainRules.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {parsedPlainRules.map((pr) => {
                const hasUsdSync = pr.usdTargetOverride !== undefined || pr.usdStopOverride !== undefined || pr.usdBeTriggerOverride !== undefined || pr.dailyProfitUsd !== undefined || pr.dailyLossUsd !== undefined;
                return (
                  <div
                    key={pr.id}
                    className={`flex flex-wrap items-start gap-2 px-2.5 py-1.5 border bg-[#0A0E14] ${
                      !pr.enabled ? 'border-[#1B222C] opacity-55' : pr.parsed ? 'border-[#00E676]/40' : 'border-[#FFB300]/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={pr.enabled}
                      onChange={(e) =>
                        setPlainRules((prev) =>
                          prev.map((x) => (x.id === pr.id ? { ...x, enabled: e.target.checked } : x))
                        )
                      }
                      className="accent-[#FF9900] mt-0.5 cursor-pointer"
                    />
                    <div className="flex-1 min-w-[200px] space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.2 text-[9px] font-mono font-bold border ${
                            pr.parsed
                              ? 'text-[#00E676] border-[#00E676]/50 bg-[#00E676]/10'
                              : 'text-[#FFB300] border-[#FFB300]/50 bg-[#FFB300]/10'
                          }`}
                        >
                          {pr.parsed ? pr.category.toUpperCase() : 'UNPARSED'}
                        </span>
                        <span className="text-[11.5px] text-[#E6E9EE]">&ldquo;{pr.text}&rdquo;</span>
                      </div>
                      <div className={`text-[10px] font-mono ${pr.parsed ? 'text-[#8EC0FF]' : 'text-[#E6CFA0]'}`}>
                        {pr.parsed ? `→ ${pr.summary}` : pr.hint}
                      </div>
                    </div>
                    {hasUsdSync && (
                      <button
                        type="button"
                        onClick={() => {
                          if (pr.usdTargetOverride !== undefined) {
                            setTargetMode('usd');
                            setTargetVal(pr.usdTargetOverride);
                          }
                          if (pr.usdStopOverride !== undefined) {
                            setStopMode('usd');
                            setStopVal(pr.usdStopOverride);
                          }
                          if (pr.usdBeTriggerOverride !== undefined) {
                            setBeMode('usd');
                            setBeTrigger(pr.usdBeTriggerOverride);
                          }
                          if (pr.dailyProfitUsd !== undefined) setDailyProfitUsd(pr.dailyProfitUsd);
                          if (pr.dailyLossUsd !== undefined) setDailyLossUsd(pr.dailyLossUsd);
                        }}
                        className="px-1.5 py-0.5 text-[9.5px] font-mono border border-[#6EA8FE]/60 text-[#6EA8FE] hover:bg-[#6EA8FE]/15"
                        title="Copy these USD amounts into the Trade Management controls below"
                      >
                        SYNC $
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPlainRules((prev) => prev.filter((x) => x.id !== pr.id))}
                      className="p-0.5 text-[#6C7787] hover:text-[#FF3D57]"
                      title="Remove rule"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 4: Complete Custom Trade Management */}
        <div className="bg-[#05070A] border border-[#1E2631] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[10px] font-mono font-bold text-[#6EA8FE] uppercase">
              4. Custom Trade Management, USD ($), Stops, Trailing, Break-Even &amp; Session Rules
            </div>
            <span className="text-[9.5px] font-mono text-[#8E99A8]">
              USD ($) auto-converts via instrument $/pt × qty (MES $5, MNQ $2, ES $50, NQ $20)
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-[11px]">
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Order Qty (ct)</label>
              <input type="number" min={1} max={20} value={orderQty} onChange={(e) => setOrderQty(Math.max(1, Number(e.target.value)))} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Stop-Loss</label>
              <div className="flex gap-1">
                <select
                  value={stopMode}
                  onChange={(e) => {
                    const next = e.target.value as StopMode;
                    setStopMode(next);
                    if (next === 'usd' && stopVal < 20) setStopVal(250);
                    else if (stopMode === 'usd' && next !== 'usd') setStopVal(1.5);
                  }}
                  className="term-input w-1/2 px-1"
                >
                  <option value="none">Off</option>
                  <option value="atr">ATR×</option>
                  <option value="points">Pts</option>
                  <option value="percent">%</option>
                  <option value="usd">USD $</option>
                </select>
                <input
                  type="number"
                  step={stopMode === 'usd' ? 25 : 0.25}
                  min={stopMode === 'usd' ? 5 : 0.1}
                  value={stopVal}
                  disabled={stopMode === 'none'}
                  onChange={(e) => setStopVal(Number(e.target.value))}
                  className="term-input w-1/2"
                  title={stopMode === 'usd' ? 'Stop-loss in USD ($)' : 'Stop-loss value'}
                />
              </div>
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Take-Profit</label>
              <div className="flex gap-1">
                <select
                  value={targetMode}
                  onChange={(e) => {
                    const next = e.target.value as TargetMode;
                    setTargetMode(next);
                    if (next === 'usd' && targetVal < 20) setTargetVal(500);
                    else if (targetMode === 'usd' && next !== 'usd') setTargetVal(2.0);
                  }}
                  className="term-input w-1/2 px-1"
                >
                  <option value="none">Off</option>
                  <option value="r_mult">R×</option>
                  <option value="atr">ATR×</option>
                  <option value="points">Pts</option>
                  <option value="percent">%</option>
                  <option value="usd">USD $</option>
                </select>
                <input
                  type="number"
                  step={targetMode === 'usd' ? 25 : 0.25}
                  min={targetMode === 'usd' ? 5 : 0.1}
                  value={targetVal}
                  disabled={targetMode === 'none'}
                  onChange={(e) => setTargetVal(Number(e.target.value))}
                  className="term-input w-1/2"
                  title={targetMode === 'usd' ? 'Take-profit in USD ($)' : 'Take-profit value'}
                />
              </div>
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Trailing Stop</label>
              <div className="flex gap-1">
                <select
                  value={trailMode}
                  onChange={(e) => {
                    const next = e.target.value as TrailMode;
                    setTrailMode(next);
                    if (next === 'usd' && trailVal < 20) setTrailVal(200);
                    else if (trailMode === 'usd' && next !== 'usd') setTrailVal(2.0);
                  }}
                  className="term-input w-1/2 px-1"
                >
                  <option value="none">Off</option>
                  <option value="atr">ATR×</option>
                  <option value="points">Pts</option>
                  <option value="percent">%</option>
                  <option value="usd">USD $</option>
                </select>
                <input
                  type="number"
                  step={trailMode === 'usd' ? 25 : 0.25}
                  min={trailMode === 'usd' ? 5 : 0.25}
                  value={trailVal}
                  disabled={trailMode === 'none'}
                  onChange={(e) => setTrailVal(Number(e.target.value))}
                  className="term-input w-1/2"
                  title={trailMode === 'usd' ? 'Trailing stop distance in USD ($)' : 'Trailing stop value'}
                />
              </div>
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Break-Even Move</label>
              <div className="flex gap-1">
                <select
                  value={beMode}
                  onChange={(e) => {
                    const next = e.target.value as BeTriggerMode;
                    setBeMode(next);
                    if (next === 'usd' && beTrigger < 20) setBeTrigger(150);
                    else if (beMode === 'usd' && next !== 'usd') setBeTrigger(1.0);
                  }}
                  className="term-input w-1/2 px-1"
                >
                  <option value="none">Off</option>
                  <option value="r_mult">R×</option>
                  <option value="atr">ATR×</option>
                  <option value="points">Pts</option>
                  <option value="usd">USD $</option>
                </select>
                <input
                  type="number"
                  step={beMode === 'usd' ? 25 : 0.25}
                  min={beMode === 'usd' ? 5 : 0.25}
                  value={beTrigger}
                  disabled={beMode === 'none'}
                  onChange={(e) => setBeTrigger(Number(e.target.value))}
                  className="term-input w-1/2"
                  title={beMode === 'usd' ? 'Open profit in USD ($) to move stop to break-even' : 'Profit trigger'}
                />
              </div>
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">ATR Len / BE Off.</label>
              <div className="flex gap-1">
                <input type="number" min={5} max={50} value={atrPeriod} onChange={(e) => setAtrPeriod(Number(e.target.value))} className="term-input w-1/2" title="ATR period" />
                <input type="number" step={0.25} min={0} value={beOffsetPts} disabled={beMode === 'none'} onChange={(e) => setBeOffsetPts(Number(e.target.value))} className="term-input w-1/2" title="Break-even lock offset pts" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-8 gap-2.5 pt-1 text-[11px]">
            <div>
              <label className="block text-[9.5px] font-mono text-[#00E676] mb-0.5">Daily Target $ (0=off)</label>
              <input type="number" min={0} step={50} value={dailyProfitUsd} onChange={(e) => setDailyProfitUsd(Math.max(0, Number(e.target.value)))} className="term-input w-full" title="Stop opening new trades after today's equity reaches +$X" />
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#FF3D57] mb-0.5">Daily Loss $ (0=off)</label>
              <input type="number" min={0} step={50} value={dailyLossUsd} onChange={(e) => setDailyLossUsd(Math.max(0, Number(e.target.value)))} className="term-input w-full" title="Stop opening new trades after today's equity drops -$X" />
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Max Hold Bars (0=off)</label>
              <input type="number" min={0} max={500} value={maxHoldBars} onChange={(e) => setMaxHoldBars(Math.max(0, Number(e.target.value)))} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Cooldown Bars (0=off)</label>
              <input type="number" min={0} max={100} value={cooldownBars} onChange={(e) => setCooldownBars(Math.max(0, Number(e.target.value)))} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] font-mono text-[#8E99A8] mb-0.5">Max Trades/Day (0=∞)</label>
              <input type="number" min={0} max={50} value={maxTradesPerDay} onChange={(e) => setMaxTradesPerDay(Math.max(0, Number(e.target.value)))} className="term-input w-full" />
            </div>
            <div className="md:col-span-2">
              <label className="flex items-center gap-1.5 text-[9.5px] font-mono text-[#8E99A8] mb-0.5 cursor-pointer">
                <input type="checkbox" checked={useSession} onChange={(e) => setUseSession(e.target.checked)} className="accent-[#FF9900]" />
                Trading Window (ET)
              </label>
              <div className="flex gap-1">
                <input value={sessStart} disabled={!useSession} onChange={(e) => setSessStart(e.target.value)} className="term-input w-1/2" placeholder="09:30" />
                <input value={sessEnd} disabled={!useSession} onChange={(e) => setSessEnd(e.target.value)} className="term-input w-1/2" placeholder="16:00" />
              </div>
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-[9.5px] font-mono text-[#8E99A8] mb-0.5 cursor-pointer">
                <input type="checkbox" checked={useEodFlat} onChange={(e) => setUseEodFlat(e.target.checked)} className="accent-[#FF9900]" />
                EOD Flat (ET)
              </label>
              <input value={eodFlatTime} disabled={!useEodFlat} onChange={(e) => setEodFlatTime(e.target.value)} className="term-input w-full" placeholder="15:45" />
            </div>
          </div>

          {/* Scaled Exit / Partial Profit-Taking (TP1) */}
          <div className="pt-2 border-t border-[#18202A] flex flex-wrap items-center gap-3 text-[11px]">
            <label className="flex items-center gap-1.5 font-mono font-bold text-[#00E676] cursor-pointer">
              <input
                type="checkbox"
                checked={usePartialTp}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUsePartialTp(next);
                  if (next && orderQty < 2) setOrderQty(2);
                }}
                className="accent-[#00E676]"
              />
              PARTIAL SCALE-OUT (TP1)
            </label>
            {usePartialTp && (
              <>
                <div className="flex items-center gap-1 font-mono text-[10px]">
                  <span className="text-[#8E99A8]">CLOSE QTY:</span>
                  <input type="number" min={1} max={10} value={partialQty} onChange={(e) => setPartialQty(Math.max(1, Number(e.target.value)))} className="term-input w-12 py-0.5" />
                </div>
                <div className="flex items-center gap-1 font-mono text-[10px]">
                  <span className="text-[#8E99A8]">AT:</span>
                  <select
                    value={partialMode}
                    onChange={(e) => {
                      const next = e.target.value as PartialMode;
                      setPartialMode(next);
                      if (next === 'usd' && partialVal < 20) setPartialVal(250);
                      else if (partialMode === 'usd' && next !== 'usd') setPartialVal(1.0);
                    }}
                    className="term-input py-0.5"
                  >
                    <option value="r_mult">R×</option>
                    <option value="atr">ATR×</option>
                    <option value="points">Pts</option>
                    <option value="usd">USD $</option>
                  </select>
                  <input
                    type="number"
                    step={partialMode === 'usd' ? 25 : 0.25}
                    min={partialMode === 'usd' ? 5 : 0.25}
                    value={partialVal}
                    onChange={(e) => setPartialVal(Math.max(partialMode === 'usd' ? 5 : 0.25, Number(e.target.value)))}
                    className="term-input w-20 py-0.5"
                  />
                </div>
                <label className="flex items-center gap-1.5 font-mono text-[10px] text-[#FFCC00] cursor-pointer">
                  <input type="checkbox" checked={partialAutoBe} onChange={(e) => setPartialAutoBe(e.target.checked)} className="accent-[#FF9900]" />
                  AUTO BREAK-EVEN AFTER TP1
                </label>
                <span className="text-[10px] font-mono text-[#626E80]">(Order Qty bumped to ≥2 ct so runner stays open)</span>
              </>
            )}
          </div>
        </div>

        {/* Instant Sandbox Result */}
        {testResult && (
          <div className="bg-[#05070A] border border-[#FF9900]/60 px-3 py-2 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] tabular-nums">
            <span className="text-[#FF9900] font-bold">SANDBOX TEST ({testResult.symbol})</span>
            <span>NET: <strong className={testResult.netPnl >= 0 ? 'text-[#00E676]' : 'text-[#FF3D57]'}>{testResult.netPnl >= 0 ? '+' : ''}${testResult.netPnl.toFixed(0)} ({testResult.returnPct.toFixed(2)}%)</strong></span>
            <span>WIN%: <strong>{testResult.winRatePct.toFixed(1)}%</strong></span>
            <span>TRADES: <strong>{testResult.trades}</strong></span>
            <span>MAX DD: <strong className="text-[#FF3D57]">{testResult.maxDdPct.toFixed(2)}%</strong></span>
          </div>
        )}

        {/* Live Generated Code Preview */}
        <div className="bg-[#000000] border border-[#1D2531]">
          <div className="px-2.5 py-1 bg-[#0C1118] border-b border-[#1D2531] text-[9.5px] font-mono text-[#8E99A8] flex justify-between">
            <span>LIVE GENERATED STRATEGY CODE (READ/EDITABLE IN TYPESCRIPT IDE)</span>
            <span className="text-[#FF9900]">RULES: {generated.ruleCount} · WARM-UP: {generated.warmup} BARS · {generated.params.length} PARAMS</span>
          </div>
          <pre className="p-2.5 text-[10.5px] leading-[1.45] text-[#DCE4F0] overflow-auto max-h-[220px]">
            {generated.code}
          </pre>
        </div>
      </div>
    </div>
  );
};
