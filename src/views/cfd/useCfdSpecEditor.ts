import { useState } from 'react';
import { CFD_PRESET_TEMPLATES } from '../../core/dataEngine';
import {
  fetchMt5SymbolInfo,
  Mt5ApiError,
  prefillCfdInstrumentFromMt5Info,
} from '../../core/cfdDataEngine';
import { Instrument } from '../../types/quant';

export function useCfdSpecEditor(
  updateInstrument: (inst: Instrument) => void,
  pushToast: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void
) {
  const [editingInst, setEditingInst] = useState<Instrument | null>(null);
  const [specNotice, setSpecNotice] = useState<string[]>([]);
  const [mt5Busy, setMt5Busy] = useState(false);

  const startTemplate = (sym: 'XAUUSD' | 'EURUSD') => {
    const tpl = CFD_PRESET_TEMPLATES[sym];
    setSpecNotice([tpl.templateNote]);
    setEditingInst({
      ...tpl.instrument,
      id: `cfd-${sym.toLowerCase()}-${Date.now().toString(36)}`,
    });
  };

  const startCustomCfd = () => {
    setSpecNotice([
      'Enter every field directly from your broker contract specification. No hidden defaults are assumed.',
    ]);
    setEditingInst({
      id: `cfd-custom-${Date.now().toString(36)}`,
      symbol: 'GBPUSD',
      root: 'GBPUSD',
      name: 'Custom CFD Spec',
      exchange: 'OTC',
      assetClass: 'cfd',
      currency: 'USD',
      quoteCurrency: 'USD',
      multiplier: 0,
      tickSize: 0.00001,
      tickValue: 0,
      defaultCommissionPerSide: 0,
      defaultExchangeFeePerSide: 0,
      rthStartEt: '00:00',
      rthEndEt: '23:59',
      rollPolicy: 'Spot CFD — overnight swap applied at server rollover time',
      timezone: 'UTC',
      contractSize: 0,
      pointSize: 0,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 100,
      commissionPerLotPerSide: 0,
      swapLongPerLotPerNight: 0,
      swapShortPerLotPerNight: 0,
      rolloverTimeServer: '00:00',
      tripleSwapWeekday: 'Wed',
      leverage: 0,
      stopOutLevelPercent: 0,
    });
  };

  const handleFillMt5 = async () => {
    if (!editingInst) return;
    setMt5Busy(true);
    setSpecNotice([]);
    try {
      const info = await fetchMt5SymbolInfo(editingInst.symbol);
      const { instrument, warnings } = prefillCfdInstrumentFromMt5Info(
        editingInst,
        info,
        editingInst.currency || 'USD'
      );
      setEditingInst(instrument);
      setSpecNotice(warnings);
      pushToast(`Prefilled ${info.symbol} from MT5 (verify before running backtests).`, 'info');
    } catch (err) {
      const msg =
        err instanceof Mt5ApiError
          ? `${err.code}: ${err.message}`
          : 'MT5 Bridge unreachable — run the app locally on the same PC as MT5.';
      setSpecNotice([msg]);
      pushToast(msg, 'error');
    } finally {
      setMt5Busy(false);
    }
  };

  const handleSaveSpec = () => {
    if (!editingInst) return;
    if (!editingInst.symbol.trim()) {
      pushToast('Symbol is required.', 'error');
      return;
    }
    const clean: Instrument = {
      ...editingInst,
      symbol: editingInst.symbol.trim().toUpperCase(),
      root: editingInst.symbol.trim().toUpperCase(),
      tickSize:
        editingInst.pointSize && editingInst.pointSize > 0
          ? editingInst.pointSize
          : editingInst.tickSize,
    };
    updateInstrument(clean);
    setEditingInst(null);
    setSpecNotice([]);
    pushToast(`Saved CFD spec: ${clean.symbol}`, 'success');
  };

  return {
    editingInst,
    setEditingInst,
    specNotice,
    setSpecNotice,
    mt5Busy,
    startTemplate,
    startCustomCfd,
    handleFillMt5,
    handleSaveSpec,
  };
}
