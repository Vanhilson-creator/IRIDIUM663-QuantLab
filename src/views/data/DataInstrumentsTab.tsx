import React from 'react';
import { Panel } from '../../components/terminal';
import { CFD_PRESET_TEMPLATES } from '../../core/dataEngine';
import { ContractSpec, Instrument } from '../../types/quant';

export interface DataInstrumentsTabProps {
  instruments: Instrument[];
  contracts: ContractSpec[];
  editingInst: Instrument | null;
  mt5FillBusy: boolean;
  mt5FillWarnings: string[];
  onSetEditingInst: (inst: Instrument | null) => void;
  onSetMt5FillWarnings: (w: string[]) => void;
  onFillFromMt5: () => void;
  onSaveInstrument: () => void;
}

export const DataInstrumentsTab: React.FC<DataInstrumentsTabProps> = ({
  instruments,
  contracts,
  editingInst,
  mt5FillBusy,
  mt5FillWarnings,
  onSetEditingInst,
  onSetMt5FillWarnings,
  onFillFromMt5,
  onSaveInstrument,
}) => (
  <div className="space-y-3">
    <Panel
      code="INST"
      title="Instrument Master (Futures & CFD Contract Specifications)"
      headerRight={
        <div className="flex items-center gap-1.5 font-num text-[10px]">
          {(['XAUUSD', 'EURUSD'] as const).map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => {
                const tpl = CFD_PRESET_TEMPLATES[sym].instrument;
                onSetMt5FillWarnings([CFD_PRESET_TEMPLATES[sym].templateNote]);
                onSetEditingInst({
                  ...tpl,
                  id: `cfd-${sym.toLowerCase()}-${Date.now().toString(36)}`,
                });
              }}
              className="term-btn-secondary py-0.5 px-2 text-[var(--t-accent)]"
            >
              + {sym} CFD Template
            </button>
          ))}
        </div>
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <table className="term-table font-num">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Description</th>
              <th>Exch</th>
              <th className="text-right">Multiplier</th>
              <th className="text-right">Tick Size</th>
              <th className="text-right">Tick Value</th>
              <th className="text-right">Comm/Side</th>
              <th className="text-right">Exch Fee/Side</th>
              <th>RTH (ET)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {instruments.map((inst) => (
              <tr key={inst.id}>
                <td className="text-[var(--t-accent)] font-bold">{inst.symbol}</td>
                <td className="text-[var(--t-text)]">{inst.name}</td>
                <td>{inst.exchange}</td>
                <td className="text-right">${inst.multiplier}</td>
                <td className="text-right">{inst.tickSize}</td>
                <td className="text-right">${inst.tickValue.toFixed(2)}</td>
                <td className="text-right">${inst.defaultCommissionPerSide.toFixed(2)}</td>
                <td className="text-right">${inst.defaultExchangeFeePerSide.toFixed(2)}</td>
                <td className="text-[var(--t-muted)]">
                  {inst.rthStartEt}–{inst.rthEndEt}
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() => onSetEditingInst({ ...inst })}
                    className="text-[var(--t-accent)] hover:underline text-[10.5px] cursor-pointer"
                  >
                    Edit Spec
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>

    {editingInst && (
      <Panel
        code="EDIT"
        title={`Edit Specification: ${editingInst.symbol} (${editingInst.assetClass.toUpperCase()})`}
        headerRight={
          <div className="flex items-center gap-2">
            {editingInst.assetClass === 'cfd' && (
              <button
                type="button"
                disabled={mt5FillBusy}
                onClick={onFillFromMt5}
                className="term-btn-secondary py-0.5 px-2 text-[10px] text-[var(--t-accent)]"
              >
                {mt5FillBusy ? 'Reading MT5...' : 'Fill from MT5'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSetEditingInst(null);
                onSetMt5FillWarnings([]);
              }}
              className="text-[10.5px] font-num text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {editingInst.assetClass === 'cfd' ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 font-num text-[10.5px]">
                <div>
                  <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Symbol (MT5 name)</label>
                  <input value={editingInst.symbol} onChange={(e) => onSetEditingInst({ ...editingInst, symbol: e.target.value, root: e.target.value })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Contract Size (verify)</label>
                  <input type="number" step="1" value={editingInst.contractSize ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, contractSize: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Point Size (verify)</label>
                  <input type="number" step="0.00001" value={editingInst.pointSize ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, pointSize: e.target.value === '' ? undefined : Number(e.target.value), tickSize: e.target.value === '' ? editingInst.tickSize : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Vol Min (verify)</label>
                  <input type="number" step="0.01" value={editingInst.volumeMin ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, volumeMin: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Vol Step (verify)</label>
                  <input type="number" step="0.01" value={editingInst.volumeStep ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, volumeStep: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Vol Max (verify)</label>
                  <input type="number" step="0.1" value={editingInst.volumeMax ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, volumeMax: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Swap Long/lot/night</label>
                  <input type="number" step="0.01" value={editingInst.swapLongPerLotPerNight ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, swapLongPerLotPerNight: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-warn)] mb-1">Swap Short/lot/night</label>
                  <input type="number" step="0.01" value={editingInst.swapShortPerLotPerNight ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, swapShortPerLotPerNight: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-cyan)] mb-1">Leverage (manual)</label>
                  <input type="number" step="1" value={editingInst.leverage ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, leverage: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
                <div>
                  <label className="block text-[9.5px] text-[var(--t-cyan)] mb-1">Stop-Out % (manual)</label>
                  <input type="number" step="1" value={editingInst.stopOutLevelPercent ?? ''} onChange={(e) => onSetEditingInst({ ...editingInst, stopOutLevelPercent: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-full" />
                </div>
              </div>
              {mt5FillWarnings.length > 0 && (
                <div className="border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[var(--t-warn)] text-[10px] font-num p-2 space-y-0.5">
                  {mt5FillWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 font-num text-[10.5px]">
              <div>
                <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Multiplier ($/pt)</label>
                <input
                  type="number"
                  step="0.5"
                  value={editingInst.multiplier}
                  onChange={(e) => {
                    const mult = Number(e.target.value);
                    onSetEditingInst({
                      ...editingInst,
                      multiplier: mult,
                      tickValue: Number((mult * editingInst.tickSize).toFixed(4)),
                    });
                  }}
                  className="term-input w-full"
                />
              </div>
              <div>
                <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Tick Size</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingInst.tickSize}
                  onChange={(e) => {
                    const ts = Number(e.target.value);
                    onSetEditingInst({
                      ...editingInst,
                      tickSize: ts,
                      tickValue: Number((editingInst.multiplier * ts).toFixed(4)),
                    });
                  }}
                  className="term-input w-full"
                />
              </div>
              <div>
                <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Tick Value ($)</label>
                <input type="number" readOnly value={editingInst.tickValue} className="term-input w-full opacity-70" />
              </div>
              <div>
                <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Comm/Side ($)</label>
                <input type="number" step="0.01" value={editingInst.defaultCommissionPerSide} onChange={(e) => onSetEditingInst({ ...editingInst, defaultCommissionPerSide: Number(e.target.value) })} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Exch Fee/Side ($)</label>
                <input type="number" step="0.01" value={editingInst.defaultExchangeFeePerSide} onChange={(e) => onSetEditingInst({ ...editingInst, defaultExchangeFeePerSide: Number(e.target.value) })} className="term-input w-full" />
              </div>
            </div>
          )}
          <div>
            <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">Documented Roll Policy</label>
            <input
              value={editingInst.rollPolicy}
              onChange={(e) => onSetEditingInst({ ...editingInst, rollPolicy: e.target.value })}
              className="term-input w-full"
            />
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={onSaveInstrument} className="term-btn-primary">
              Save Instrument Spec
            </button>
          </div>
        </div>
      </Panel>
    )}

    <Panel code="ROLL" title="Contract Calendar & Roll Schedule" bodyClassName="p-0">
      <table className="term-table font-num">
        <thead>
          <tr>
            <th>Contract</th>
            <th>Expiry</th>
            <th>First Notice</th>
            <th>Last Trade</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {contracts.map((c) => (
            <tr key={c.id}>
              <td className="text-[var(--t-text)] font-bold">{c.code}</td>
              <td>{c.expiry}</td>
              <td className="text-[var(--t-muted)]">{c.firstNotice}</td>
              <td className="text-[var(--t-muted)]">{c.lastTrade}</td>
              <td
                style={{
                  color:
                    c.status === 'active'
                      ? 'var(--t-gain)'
                      : c.status === 'upcoming'
                      ? 'var(--t-accent)'
                      : 'var(--t-dim)',
                }}
              >
                {c.status}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  </div>
);
