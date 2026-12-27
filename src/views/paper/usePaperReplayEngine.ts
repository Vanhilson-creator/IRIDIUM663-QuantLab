import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompiledStrategyFn, compileStrategyCode } from '../../core/strategies';
import { fastHashHex, fromCents, makeId, shortHash, toCents } from '../../core/math';
import { MacroBlackoutRule } from '../../core/macroCalendar';
import {
  Bar,
  DatasetManifest,
  DeploymentAuditEvent,
  DeploymentPackage,
  Instrument,
  RiskGatewayEvent,
  RiskGatewayLimits,
  Strategy,
  StrategyVersion,
} from '../../types/quant';
import { calcPositionGrossCents, PaperPosition, ReplayEquityPt } from './paperShared';
import { executePaperReplayBar, ReplayMutableState } from './paperReplayHelpers';

interface UsePaperReplayEngineArgs {
  selectedStrategy: Strategy | undefined;
  selectedVersion: StrategyVersion | undefined;
  selectedDataset: DatasetManifest | undefined;
  selectedInstrument: Instrument | undefined;
  isCfd: boolean;
  orderQty: number;
  initialCapital: number;
  limits: RiskGatewayLimits;
  macroRules: MacroBlackoutRule[];
  staleFeedInjected: boolean;
  setStaleFeedInjected: React.Dispatch<React.SetStateAction<boolean>>;
  killSwitchSeq: number;
  getBars: (datasetId: string) => Promise<Bar[]>;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  setShadowAutoPoll: React.Dispatch<React.SetStateAction<boolean>>;
  setScanAuto: React.Dispatch<React.SetStateAction<boolean>>;
  setHeartbeatUtc: React.Dispatch<React.SetStateAction<string>>;
}

export function usePaperReplayEngine(args: UsePaperReplayEngineArgs) {
  const {
    selectedStrategy,
    selectedVersion,
    selectedDataset,
    selectedInstrument,
    isCfd,
    orderQty,
    initialCapital,
    limits,
    macroRules,
    staleFeedInjected,
    setStaleFeedInjected,
    killSwitchSeq,
    getBars,
    pushToast,
    setShadowAutoPoll,
    setScanAuto,
    setHeartbeatUtc,
  } = args;

  const [pkg, setPkg] = useState<DeploymentPackage | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [cursorIdx, setCursorIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 3 | 10>(3);
  const [killSwitchActive, setKillSwitchActive] = useState(false);
  const [equityPoints, setEquityPoints] = useState<ReplayEquityPt[]>([]);
  const [riskEvents, setRiskEvents] = useState<RiskGatewayEvent[]>([]);
  const [auditEvents, setAuditEvents] = useState<DeploymentAuditEvent[]>([]);
  const [posState, setPosState] = useState<PaperPosition | null>(null);
  const [cash, setCash] = useState(50_000);
  const [realisedPnl, setRealisedPnl] = useState(0);
  const [sessionOrders, setSessionOrders] = useState(0);
  const [blockedCount, setBlockedCount] = useState(0);
  const [allowedCount, setAllowedCount] = useState(0);
  const [tradesClosed, setTradesClosed] = useState(0);

  const compiledRef = useRef<CompiledStrategyFn | null>(null);
  const mutableRef = useRef<ReplayMutableState>({
    stratState: {},
    pos: null,
    cashCents: toCents(50_000),
    realisedCents: 0,
    dayKey: '',
    dayOrders: 0,
    dayRealisedCents: 0,
    idempotencySet: new Set(),
    pendingIntent: null,
  });

  const appendAudit = useCallback(
    (packageId: string, eventType: DeploymentAuditEvent['eventType'], detail: string, ts?: string) => {
      setAuditEvents((prev) => [
        {
          id: makeId('AUD'),
          packageId,
          timestampUtc: ts || new Date().toISOString(),
          eventType,
          detail,
        },
        ...prev.slice(0, 149),
      ]);
    },
    []
  );

  const appendRisk = useCallback((evt: Omit<RiskGatewayEvent, 'id'>) => {
    setRiskEvents((prev) => [{ ...evt, id: makeId('RG') }, ...prev.slice(0, 149)]);
  }, []);

  const resetReplayEngine = useCallback(
    (sealedPkg: DeploymentPackage, loadedBars: Bar[]) => {
      setPlaying(false);
      setCursorIdx(0);
      setKillSwitchActive(false);
      setStaleFeedInjected(false);
      setEquityPoints([]);
      setRiskEvents([]);
      setPosState(null);
      setCash(initialCapital);
      setRealisedPnl(0);
      setSessionOrders(0);
      setBlockedCount(0);
      setAllowedCount(0);
      setTradesClosed(0);
      setHeartbeatUtc(loadedBars[0]?.timestampUtc || '—');

      mutableRef.current = {
        stratState: {},
        pos: null,
        cashCents: toCents(initialCapital),
        realisedCents: 0,
        dayKey: '',
        dayOrders: 0,
        dayRealisedCents: 0,
        idempotencySet: new Set(),
        pendingIntent: null,
      };
      appendAudit(
        sealedPkg.packageId,
        'REPLAY_RESET',
        `Paper replay armed across ${loadedBars.length} bars.`
      );
    },
    [appendAudit, initialCapital, setHeartbeatUtc, setStaleFeedInjected]
  );

  const handleSealPackage = async () => {
    if (!selectedStrategy || !selectedVersion || !selectedDataset || !selectedInstrument) return;
    const { fn, errors } = compileStrategyCode(selectedVersion.code);
    if (!fn || errors.length > 0) {
      pushToast(`Cannot seal package: ${errors.join(' | ')}`, 'error');
      return;
    }
    const loadedBars = await getBars(selectedDataset.id);
    if (loadedBars.length === 0) {
      pushToast('Selected dataset has no readable OHLCV bars.', 'error');
      return;
    }
    const windowBars = loadedBars.slice(-400);
    const riskPolicyHash = fastHashHex(JSON.stringify(limits));
    const sealed: DeploymentPackage = {
      packageId: makeId('PKG'),
      strategyId: selectedStrategy.id,
      strategyName: selectedStrategy.name,
      strategyVersionId: selectedVersion.id,
      strategyVersion: selectedVersion.version,
      codeHash: selectedVersion.codeHash,
      datasetId: selectedDataset.id,
      datasetName: selectedDataset.name,
      datasetFingerprint: selectedDataset.fingerprint,
      instrumentId: selectedInstrument.id,
      symbol: selectedInstrument.symbol,
      params: { ...selectedVersion.defaultParams },
      riskLimits: { ...limits, allowedSymbols: [...limits.allowedSymbols] },
      riskPolicyHash,
      createdAtUtc: new Date().toISOString(),
      environment: 'paper_replay',
    };
    compiledRef.current = fn;
    setBars(windowBars);
    setPkg(sealed);
    setAuditEvents([
      {
        id: makeId('AUD'),
        packageId: sealed.packageId,
        timestampUtc: sealed.createdAtUtc,
        eventType: 'PACKAGE_SEALED',
        detail: `Sealed immutable bundle ${sealed.packageId} (code ${shortHash(sealed.codeHash)}, data ${shortHash(sealed.datasetFingerprint)}, risk ${shortHash(sealed.riskPolicyHash)}).`,
      },
    ]);
    resetReplayEngine(sealed, windowBars);
    pushToast(`Sealed paper deployment package ${sealed.packageId}.`, 'success');
  };

  const stepOneBar = useCallback(() => {
    if (!pkg || !compiledRef.current || !selectedInstrument || cursorIdx >= bars.length) {
      setPlaying(false);
      return;
    }
    const res = executePaperReplayBar({
      pkg,
      compiled: compiledRef.current,
      inst: selectedInstrument,
      bars,
      cursorIdx,
      orderQty,
      isCfd,
      killSwitchActive,
      staleFeedInjected,
      macroRules,
      refs: mutableRef.current,
      appendAudit,
      appendRisk,
    });
    if (res.haltReplay) setPlaying(false);
    if (res.tradesClosedDelta > 0) setTradesClosed((n) => n + res.tradesClosedDelta);
    if (res.allowedDelta > 0) setAllowedCount((c) => c + res.allowedDelta);
    if (res.blockedDelta > 0) setBlockedCount((c) => c + res.blockedDelta);
    if (res.sessionOrdersReset || res.sessionOrdersValue !== sessionOrders) {
      setSessionOrders(res.sessionOrdersValue);
    }
    const m = mutableRef.current;
    setPosState(m.pos ? { ...m.pos } : null);
    setCash(fromCents(m.cashCents));
    setRealisedPnl(fromCents(m.realisedCents));
    setHeartbeatUtc(bars[cursorIdx].timestampUtc);
    setEquityPoints((prev) => [
      ...prev.slice(-240),
      { step: cursorIdx, label: res.label, equity: res.equity, close: res.close },
    ]);
    setCursorIdx((i) => i + 1);
  }, [
    appendAudit,
    appendRisk,
    bars,
    cursorIdx,
    isCfd,
    killSwitchActive,
    macroRules,
    orderQty,
    pkg,
    selectedInstrument,
    sessionOrders,
    setHeartbeatUtc,
    staleFeedInjected,
  ]);

  useEffect(() => {
    if (!playing) return;
    const intervalMs = speed === 10 ? 80 : speed === 3 ? 220 : 650;
    const id = window.setInterval(stepOneBar, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, speed, stepOneBar]);

  useEffect(() => {
    if (killSwitchSeq === 0) return;
    setPlaying(false);
    setShadowAutoPoll(false);
    setScanAuto(false);
    setKillSwitchActive(true);
    mutableRef.current.pendingIntent = null;
    if (pkg) {
      appendAudit(
        pkg.packageId,
        'KILL_SWITCH_ENGAGED',
        'Global Kill Switch engaged — halted replay, shadow auto-poll, and live scanner loops.'
      );
    }
  }, [killSwitchSeq, pkg, appendAudit, setShadowAutoPoll, setScanAuto]);

  const handleKillSwitch = () => {
    if (!pkg) return;
    setPlaying(false);
    setKillSwitchActive(true);
    mutableRef.current.pendingIntent = null;
    const m = mutableRef.current;
    if (
      pkg.riskLimits.killSwitchPolicy === 'cancel_and_flatten' &&
      m.pos &&
      bars[Math.max(0, cursorIdx - 1)]
    ) {
      const lastBar = bars[Math.max(0, cursorIdx - 1)];
      const p = m.pos;
      const inst = selectedInstrument;
      const feePerSideCents =
        inst?.assetClass === 'cfd'
          ? toCents(inst.commissionPerLotPerSide ?? 0)
          : toCents((inst?.defaultCommissionPerSide ?? 0.62) + (inst?.defaultExchangeFeePerSide ?? 0.35));
      const grossCents = calcPositionGrossCents(p, lastBar.close);
      const feeCents = Math.round(feePerSideCents * p.qty);
      m.cashCents += grossCents - feeCents;
      m.realisedCents += grossCents - feeCents;
      m.pos = null;
      setPosState(null);
      setCash(fromCents(m.cashCents));
      setRealisedPnl(fromCents(m.realisedCents));
      setTradesClosed((n) => n + 1);
      appendAudit(
        pkg.packageId,
        'KILL_SWITCH_ENGAGED',
        `EMERGENCY KILL SWITCH: Halted feed, cancelled working orders, flattened ${p.side.toUpperCase()} ${p.qty} @ ${lastBar.close.toFixed(2)}.`
      );
    } else {
      appendAudit(
        pkg.packageId,
        'KILL_SWITCH_ENGAGED',
        `EMERGENCY KILL SWITCH: Halted feed & cancelled pending orders (policy: ${pkg.riskLimits.killSwitchPolicy}).`
      );
    }
    pushToast('Emergency Kill Switch engaged — all new paper orders locked.', 'error');
  };

  const handleResetKillSwitch = () => {
    if (!pkg) return;
    setKillSwitchActive(false);
    appendAudit(pkg.packageId, 'KILL_SWITCH_RESET', 'Operator manually cleared kill switch lock.');
    pushToast('Kill switch cleared by operator.', 'info');
  };

  const currentBar = bars[Math.max(0, cursorIdx - 1)];
  const unrealisedPnl = useMemo(() => {
    if (!posState || !currentBar) return 0;
    return fromCents(calcPositionGrossCents(posState, currentBar.close));
  }, [posState, currentBar]);

  return {
    pkg,
    bars,
    cursorIdx,
    playing,
    setPlaying,
    speed,
    setSpeed,
    killSwitchActive,
    equityPoints,
    riskEvents,
    auditEvents,
    posState,
    liveEquity: cash + unrealisedPnl,
    realisedPnl,
    unrealisedPnl,
    sessionOrders,
    blockedCount,
    allowedCount,
    tradesClosed,
    appendAudit,
    resetReplayEngine,
    handleSealPackage,
    stepOneBar,
    handleKillSwitch,
    handleResetKillSwitch,
  };
}
