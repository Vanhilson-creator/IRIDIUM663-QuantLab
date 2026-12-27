import React from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import { Instrument } from '../../types/quant';

interface CfdSpecsTabProps {
  cfdInstruments: Instrument[];
  editingInst: Instrument | null;
  setEditingInst: (inst: Instrument | null) => void;
  specNotice: string[];
  setSpecNotice: (n: string[]) => void;
  mt5Busy: boolean;
  onStartTemplate: (sym: 'XAUUSD' | 'EURUSD') => void;
  onStartCustom: () => void;
  onFillMt5: () => void;
  onSaveSpec: () => void;
}

export const CfdSpecsTab: React.FC<CfdSpecsTabProps> = ({
  cfdInstruments,
  editingInst,
  setEditingInst,
  specNotice,
  setSpecNotice,
  mt5Busy,
  onStartTemplate,
  onStartCustom,
  onFillMt5,
  onSaveSpec,
}) => (
  <div className="space-y-2">
    <Panel
      code="SPEC"
      title={`CFD Broker Contract Specifications (${cfdInstruments.length})`}
      bodyClassName="p-0"
      headerRight={
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => onStartTemplate('XAUUSD')} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
            + XAUUSD Template
          </button>
          <button type="button" onClick={() => onStartTemplate('EURUSD')} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
            + EURUSD Template
          </button>
          <button type="button" onClick={onStartCustom} className="term-btn-primary py-0.5 px-2 text-[9.5px] inline-flex items-center gap-1">
            <Plus className="w-3 h-3" /> Custom CFD
          </button>
        </div>
      }
    >
      <div className="px-2.5 py-1.5 border-b border-[var(--t-rule)] bg-[var(--t-panel-alt)] text-[10px] font-num text-[var(--t-muted)]">
        Templates are starting points only — verify contract size, lot steps, commission per lot, swap rates, rollover time, leverage, and stop-out level against your broker&apos;s live spec (or use <strong className="text-[var(--t-accent)]">Fill from MT5</strong>).
      </div>
      <div className="overflow-x-auto">
        <table className="term-table font-num">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Status</th>
              <th>Name</th>
              <th className="text-right">Contract Size</th>
              <th className="text-right">Point</th>
              <th className="text-right">Lots (min/step/max)</th>
              <th className="text-right">Comm/Lot/Side</th>
              <th className="text-right">Swap L / S</th>
              <th>3× Day / Roll</th>
              <th className="text-right">Lev / StopOut</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {cfdInstruments.map((i) => {
              const missing: string[] = [];
              if (!(i.contractSize && i.contractSize > 0)) missing.push('contractSize');
              if (!(i.pointSize && i.pointSize > 0)) missing.push('pointSize');
              if (!(i.volumeMin && i.volumeMin > 0)) missing.push('volumeMin');
              if (!(i.volumeStep && i.volumeStep > 0)) missing.push('volumeStep');
              if (!(i.leverage && i.leverage > 0)) missing.push('leverage');
              const readySpec = missing.length === 0;
              return (
                <tr key={i.id}>
                  <td className="text-[var(--t-cyan)] font-bold">{i.symbol}</td>
                  <td>
                    <span
                      title={readySpec ? 'All required sizing & margin fields entered.' : `Missing: ${missing.join(', ')}`}
                      className="px-1.5 py-0.5 text-[9.5px] font-bold border"
                      style={{
                        borderColor: readySpec ? 'var(--t-gain)' : 'var(--t-warn)',
                        color: readySpec ? 'var(--t-gain)' : 'var(--t-warn)',
                      }}
                    >
                      {readySpec ? 'COMPLETE' : `MISSING (${missing.length})`}
                    </span>
                  </td>
                  <td className="text-[var(--t-text)]">{i.name}</td>
                  <td className="text-right">{i.contractSize ?? 0}</td>
                  <td className="text-right">{i.pointSize ?? i.tickSize}</td>
                  <td className="text-right">{i.volumeMin ?? 0} / {i.volumeStep ?? 0} / {i.volumeMax ?? 0}</td>
                  <td className="text-right">${(i.commissionPerLotPerSide ?? 0).toFixed(2)}</td>
                  <td className="text-right">{i.swapLongPerLotPerNight ?? 0} / {i.swapShortPerLotPerNight ?? 0}</td>
                  <td>{i.tripleSwapWeekday || 'Wed'} @ {i.rolloverTimeServer || '00:00'}</td>
                  <td className="text-right">{i.leverage ?? 0}:1 / {i.stopOutLevelPercent ?? 0}%</td>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingInst({ ...i });
                        setSpecNotice([]);
                      }}
                      className="text-[var(--t-cyan)] hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {cfdInstruments.length === 0 && (
          <div className="p-3">
            <SmallSampleBanner
              count={0}
              insufficient
              reason="No CFD specs saved yet. Click + XAUUSD Template, + EURUSD Template, or + Custom CFD above."
            />
          </div>
        )}
      </div>
    </Panel>

    {editingInst && (
      <Panel
        code="EDIT"
        title={`Edit Broker Spec · ${editingInst.symbol}`}
        headerRight={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={mt5Busy}
              onClick={onFillMt5}
              className="term-btn-secondary py-0.5 px-2 text-[9.5px]"
            >
              {mt5Busy ? 'Reading MT5...' : 'Fill from MT5'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingInst(null);
                setSpecNotice([]);
              }}
              className="text-[10px] text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {specNotice.length > 0 && (
            <div className="px-2.5 py-2 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[10.5px] font-num text-[var(--t-warn)] space-y-0.5">
              {specNotice.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[10.5px] font-num">
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Symbol</label>
              <input value={editingInst.symbol} onChange={(e) => setEditingInst({ ...editingInst, symbol: e.target.value.toUpperCase() })} className="term-input w-full uppercase" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Display Name / Broker</label>
              <input value={editingInst.name} onChange={(e) => setEditingInst({ ...editingInst, name: e.target.value })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Quote Currency</label>
              <input value={editingInst.quoteCurrency || 'USD'} onChange={(e) => setEditingInst({ ...editingInst, quoteCurrency: e.target.value.toUpperCase() })} className="term-input w-full uppercase" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Contract Size (units/lot)</label>
              <input type="number" step="any" value={editingInst.contractSize ?? 0} onChange={(e) => setEditingInst({ ...editingInst, contractSize: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Point Size</label>
              <input type="number" step="any" value={editingInst.pointSize ?? 0} onChange={(e) => setEditingInst({ ...editingInst, pointSize: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Volume Min (lots)</label>
              <input type="number" step="any" value={editingInst.volumeMin ?? 0} onChange={(e) => setEditingInst({ ...editingInst, volumeMin: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Volume Step (lots)</label>
              <input type="number" step="any" value={editingInst.volumeStep ?? 0} onChange={(e) => setEditingInst({ ...editingInst, volumeStep: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Volume Max (lots)</label>
              <input type="number" step="any" value={editingInst.volumeMax ?? 0} onChange={(e) => setEditingInst({ ...editingInst, volumeMax: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Comm / Lot / Side ($)</label>
              <input type="number" step="any" value={editingInst.commissionPerLotPerSide ?? 0} onChange={(e) => setEditingInst({ ...editingInst, commissionPerLotPerSide: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Swap Long / Lot / Night</label>
              <input type="number" step="any" value={editingInst.swapLongPerLotPerNight ?? 0} onChange={(e) => setEditingInst({ ...editingInst, swapLongPerLotPerNight: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Swap Short / Lot / Night</label>
              <input type="number" step="any" value={editingInst.swapShortPerLotPerNight ?? 0} onChange={(e) => setEditingInst({ ...editingInst, swapShortPerLotPerNight: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Rollover Time (HH:MM)</label>
              <input value={editingInst.rolloverTimeServer || '00:00'} onChange={(e) => setEditingInst({ ...editingInst, rolloverTimeServer: e.target.value })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Triple-Swap Weekday</label>
              <select
                value={editingInst.tripleSwapWeekday || 'Wed'}
                onChange={(e) =>
                  setEditingInst({
                    ...editingInst,
                    tripleSwapWeekday: e.target.value as NonNullable<Instrument['tripleSwapWeekday']>,
                  })
                }
                className="term-input w-full"
              >
                {(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Leverage (e.g. 100)</label>
              <input type="number" step="1" min={0} value={editingInst.leverage ?? 0} onChange={(e) => setEditingInst({ ...editingInst, leverage: Number(e.target.value) })} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Stop-Out Level (%)</label>
              <input type="number" step="any" min={0} value={editingInst.stopOutLevelPercent ?? 0} onChange={(e) => setEditingInst({ ...editingInst, stopOutLevelPercent: Number(e.target.value) })} className="term-input w-full" />
            </div>
          </div>
          <div className="flex justify-end pt-2 border-t border-[var(--t-rule)]">
            <button type="button" onClick={onSaveSpec} className="term-btn-primary">
              Save Broker Spec
            </button>
          </div>
        </div>
      </Panel>
    )}
  </div>
);
