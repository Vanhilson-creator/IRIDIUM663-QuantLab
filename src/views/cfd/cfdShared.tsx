import React from 'react';
import { DatasetManifest, Instrument } from '../../types/quant';

export interface StressRow {
  multiplier: number;
  status: string;
  trades: number;
  netPnl: number;
  profitFactor: string;
  maxDrawdownPct: number;
  winRatePct: number;
  totalCommission: number;
  totalSwap: number;
  errorMessage?: string;
}

export function isCfdDataset(ds: DatasetManifest, instruments: Instrument[]): boolean {
  if (
    ds.provider === 'dukascopy-node' ||
    ds.provider === 'mt5-bridge' ||
    ds.provider === 'csv-mt5' ||
    ds.priceBasis === 'bid'
  ) {
    return true;
  }
  const inst = instruments.find((i) => i.id === ds.instrumentId);
  if (inst?.assetClass === 'cfd') return true;
  const sym = ds.symbol.toUpperCase();
  return /^(XAU|XAG|EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF)/.test(sym) && !sym.includes('=F');
}

export function formatPriceAuto(val: number): string {
  if (!Number.isFinite(val)) return '—';
  return val < 10 ? val.toFixed(5) : val.toFixed(2);
}

export const CfdSourceBadge: React.FC<{ ds: DatasetManifest }> = ({ ds }) => {
  const prov = ds.provider || ds.sourceType;
  const color =
    prov === 'dukascopy-node'
      ? 'var(--t-cyan)'
      : prov === 'mt5-bridge'
      ? 'var(--t-gain)'
      : prov === 'csv-mt5'
      ? 'var(--t-warn)'
      : 'var(--t-muted)';
  return (
    <span
      className="inline-block px-1.5 py-0.5 text-[9.5px] font-bold border font-num"
      style={{ borderColor: color, color }}
    >
      {prov}
    </span>
  );
};
