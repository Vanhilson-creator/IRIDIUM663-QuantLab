import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { shortHash } from '../../core/math';
import {
  DatasetManifest,
  DeploymentPackage,
  Instrument,
  RiskGatewayLimits,
  Strategy,
} from '../../types/quant';

interface PaperReplayStageAProps {
  envMode: 'futures' | 'cfd';
  isCfd: boolean;
  visibleStrategies: Strategy[];
  visibleDatasets: DatasetManifest[];
  visibleInstruments: Instrument[];
  strategyId: string;
  datasetId: string;
  selectedInstrument: Instrument | undefined;
  orderQty: number;
  initialCapital: number;
  limits: RiskGatewayLimits;
  pkg: DeploymentPackage | null;
  onStrategyChange: (id: string) => void;
  onDatasetChange: (id: string) => void;
  onInstrumentChange: (id: string) => void;
  onOrderQtyChange: (qty: number) => void;
  onInitialCapitalChange: (val: number) => void;
  onLimitsChange: React.Dispatch<React.SetStateAction<RiskGatewayLimits>>;
  onSealPackage: () => void;
}

export const PaperReplayStageA: React.FC<PaperReplayStageAProps> = ({
  envMode,
  isCfd,
  visibleStrategies,
  visibleDatasets,
  visibleInstruments,
  strategyId,
  datasetId,
  selectedInstrument,
  orderQty,
  initialCapital,
  limits,
  pkg,
  onStrategyChange,
  onDatasetChange,
  onInstrumentChange,
  onOrderQtyChange,
  onInitialCapitalChange,
  onLimitsChange,
  onSealPackage,
}) => (
  <Panel
    code="STAGE A"
    title="Deployment Package & Fail-Closed Risk Policy"
    subtitle={envMode === 'cfd' ? 'CFD' : undefined}
    headerRight={
      pkg ? (
        <span className="font-num text-[10.5px] text-[var(--t-gain)] inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          {pkg.packageId} · code {shortHash(pkg.codeHash)} · risk {shortHash(pkg.riskPolicyHash)}
        </span>
      ) : undefined
    }
    bodyClassName="space-y-3"
  >
    <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          Strategy
        </label>
        <select
          value={strategyId}
          onChange={(e) => onStrategyChange(e.target.value)}
          className="term-input w-full"
        >
          {visibleStrategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          Replay Dataset
        </label>
        <select
          value={datasetId}
          onChange={(e) => onDatasetChange(e.target.value)}
          className="term-input w-full"
        >
          {visibleDatasets.length === 0 ? (
            <option value="">
              {envMode === 'cfd' ? 'No CFD datasets loaded' : 'No datasets loaded'}
            </option>
          ) : (
            visibleDatasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))
          )}
        </select>
      </div>
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          {isCfd ? 'Lots / Max Ord' : 'Order Qty / Max Ord'}
        </label>
        <div className="flex gap-1">
          <input
            type="number"
            min={isCfd ? selectedInstrument?.volumeMin ?? 0.01 : 1}
            max={isCfd ? selectedInstrument?.volumeMax ?? 100 : 10}
            step={isCfd ? selectedInstrument?.volumeStep ?? 0.01 : 1}
            value={orderQty}
            onChange={(e) => {
              const v = Number(e.target.value);
              onOrderQtyChange(
                isCfd ? Math.max(0.0001, v || 0.01) : Math.max(1, Math.floor(v || 1))
              );
            }}
            className="term-input w-1/2"
            title={isCfd ? 'CFD Lots' : 'Order Qty'}
          />
          <input
            type="number"
            min={isCfd ? 0.01 : 1}
            step={isCfd ? 0.01 : 1}
            max={100}
            value={limits.maxOrderQty}
            onChange={(e) =>
              onLimitsChange((prev) => ({
                ...prev,
                maxOrderQty: Math.max(isCfd ? 0.01 : 1, Number(e.target.value)),
              }))
            }
            className="term-input w-1/2"
            title="Max Order Qty"
          />
        </div>
      </div>
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          Max Daily Loss ($)
        </label>
        <input
          type="number"
          min={50}
          step={50}
          value={limits.maxDailyLoss}
          onChange={(e) =>
            onLimitsChange((prev) => ({
              ...prev,
              maxDailyLoss: Math.max(50, Number(e.target.value)),
            }))
          }
          className="term-input w-full"
        />
      </div>
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          Max Orders / Session
        </label>
        <input
          type="number"
          min={1}
          max={50}
          value={limits.maxOrdersPerSession}
          onChange={(e) =>
            onLimitsChange((prev) => ({
              ...prev,
              maxOrdersPerSession: Math.max(1, Number(e.target.value)),
            }))
          }
          className="term-input w-full"
        />
      </div>
      <div>
        <label className="block text-[10px] font-num uppercase text-[var(--t-accent)] mb-1">
          Kill Switch Policy
        </label>
        <select
          value={limits.killSwitchPolicy}
          onChange={(e) =>
            onLimitsChange((prev) => ({
              ...prev,
              killSwitchPolicy: e.target.value as RiskGatewayLimits['killSwitchPolicy'],
            }))
          }
          className="term-input w-full"
        >
          <option value="cancel_and_flatten">Cancel &amp; Flatten</option>
          <option value="cancel_only">Cancel Working Only</option>
        </select>
      </div>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--t-rule)]">
      <div className="flex flex-wrap items-center gap-3 text-[11px] font-num text-[var(--t-muted)]">
        <label className="flex items-center gap-1.5">
          <span>Instrument Spec</span>
          <select
            value={selectedInstrument?.id || ''}
            onChange={(e) => onInstrumentChange(e.target.value)}
            className="term-input py-0.5"
          >
            {visibleInstruments.length === 0 ? (
              <option value="">No CFD specs configured</option>
            ) : (
              visibleInstruments.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.symbol} ({i.assetClass.toUpperCase()})
                </option>
              ))
            )}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <span>Paper Capital ($)</span>
          <input
            type="number"
            step={5000}
            value={initialCapital}
            onChange={(e) => onInitialCapitalChange(Math.max(5000, Number(e.target.value)))}
            className="term-input w-24 py-0.5"
          />
        </label>
        <span>Allow-list: {limits.allowedSymbols.join(', ')}</span>
        {selectedInstrument && !limits.allowedSymbols.includes(selectedInstrument.symbol) && (
          <button
            type="button"
            onClick={() =>
              onLimitsChange((prev) => ({
                ...prev,
                allowedSymbols: [...prev.allowedSymbols, selectedInstrument.symbol],
              }))
            }
            className="px-2 py-0.5 border border-[var(--t-accent)] text-[var(--t-accent)] hover:bg-[var(--t-panel-alt)] text-[10px] cursor-pointer"
          >
            + Allow {selectedInstrument.symbol}
          </button>
        )}
      </div>
      <button type="button" onClick={onSealPackage} className="term-btn-primary">
        Seal Immutable Paper Package
      </button>
    </div>
  </Panel>
);
