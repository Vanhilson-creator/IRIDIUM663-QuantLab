import type { AssetClass, BacktestRunSummary, ResearchReport, WorkspaceMetadata } from '../types/quant';

export type Desk = 'futures' | 'cfd' | 'equity';
export const ALL_DESKS: Desk[] = ['futures', 'cfd', 'equity'];
export const DESK_LABEL: Record<Desk, string> = { futures: 'FUTURES', cfd: 'CFD', equity: 'EQUITIES' };

interface DeskRef {
  instrumentId?: string;
  datasetId?: string;
  assetClass?: AssetClass;
}
type DeskMeta = Pick<WorkspaceMetadata, 'instruments' | 'datasets' | 'runs'>;

const fromClass = (c?: AssetClass): Desk | null =>
  c === 'equity' || c === 'etf' ? 'equity' : c === 'cfd' || c === 'fx' ? 'cfd' : c === 'futures' ? 'futures' : null;

/** Which desk an item belongs to. Returns null when it cannot be told (such items are kept). */
export function deskOf(ref: DeskRef, meta: DeskMeta): Desk | null {
  const ds = meta.datasets.find((d) => d.id === ref.datasetId);
  if (ds?.provider === 'alpaca') return 'equity';
  if (ds && (ds.provider === 'dukascopy-node' || ds.provider === 'mt5-bridge' || ds.provider === 'csv-mt5')) return 'cfd';
  const inst = meta.instruments.find((i) => i.id === (ref.instrumentId || ds?.instrumentId));
  return fromClass(ref.assetClass) ?? fromClass(inst?.assetClass);
}

export const deskOfRun = (r: BacktestRunSummary, meta: DeskMeta): Desk | null =>
  r.alpacaFeed !== undefined || r.equityExecutionSummary !== undefined
    ? 'equity'
    : r.spreadSource !== undefined
    ? 'cfd'
    : deskOf(r, meta);

export function deskOfReport(r: ResearchReport, meta: DeskMeta): Desk | null {
  const run = meta.runs.find((x) => x.id === r.runId);
  return run ? deskOfRun(run, meta) : deskOf(r.reproducibilityManifest?.configSnapshot ?? {}, meta);
}

export function deskOfCollector(
  c: { datasetId?: string; provider?: string; symbol: string },
  meta: DeskMeta
): Desk | null {
  if (c.provider === 'alpaca') return 'equity';
  const known = deskOf({ datasetId: c.datasetId }, meta);
  if (known) return known;
  const inst = meta.instruments.find((i) => i.symbol.toUpperCase() === c.symbol.toUpperCase());
  return fromClass(inst?.assetClass) ?? (c.symbol.endsWith('=F') ? 'futures' : null);
}

/** Unassigned items are only touched when every desk is selected. */
export const inScope = (desk: Desk | null, selected: Desk[]): boolean =>
  desk ? selected.includes(desk) : ALL_DESKS.every((d) => selected.includes(d));

export function splitWorkspace(meta: WorkspaceMetadata, selected: Desk[]) {
  const split = <T,>(items: T[], desk: (t: T) => Desk | null) => ({
    picked: items.filter((i) => inScope(desk(i), selected)),
    kept: items.filter((i) => !inScope(desk(i), selected)),
  });
  return {
    runs: split(meta.runs, (r) => deskOfRun(r, meta)),
    experiments: split(meta.experiments, (e) => deskOf(e, meta)),
    hypotheses: split(meta.hypotheses, (h) => deskOf(h, meta)),
    reports: split(meta.reports, (r) => deskOfReport(r, meta)),
  };
}

/** Merge by id; entries in `first` win. */
export const mergeById = <T extends { id: string }>(first: T[], second: T[] = []): T[] => {
  const ids = new Set(first.map((x) => x.id));
  return [...first, ...second.filter((x) => !ids.has(x.id))];
};
