import type {
  AlpacaAdjustment,
  AlpacaFeed,
  DatasetManifest,
  Instrument,
  SessionType,
  Timeframe,
} from '../types/quant';
import {
  buildAlpacaDatasetManifestNote,
  type AlpacaDownloadResponse,
} from './alpacaEngine';
import { computeDatasetFingerprint, validateBarsQuality } from './dataEngine';
import { makeId, shortHash } from './math';

const KNOWN_ETFS = new Set([
  'SPY', 'QQQ', 'IWM', 'DIA', 'VTI', 'VOO', 'VEA', 'VWO', 'XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLP', 'XLY', 'XLU', 'XLB', 'XLRE', 'XLC', 'GLD', 'SLV', 'TLT', 'IEF', 'SHY', 'HYG', 'LQD', 'TQQQ', 'SQQQ', 'ARKK', 'SMH', 'SOXX',
]);

export function inferIsEquityEtf(symbol: string, name?: string): boolean {
  if (KNOWN_ETFS.has(symbol.toUpperCase())) return true;
  if (name && /\b(ETF|EXCHANGE TRADED|FUND|TRUST|INDEX|SPDR|ISHARES|VANGUARD|INVESCO)\b/i.test(name)) {
    return true;
  }
  return false;
}

export function rangeToStartEndDates(
  range: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y'
): { startDate: string; endDate: string } {
  const end = new Date();
  const daysBack =
    range === '5d'
      ? 5
      : range === '1mo'
      ? 31
      : range === '60d'
      ? 60
      : range === '3mo'
      ? 92
      : range === '6mo'
      ? 183
      : range === '1y'
      ? 365
      : 730;
  const start = new Date(end.getTime() - daysBack * 86_400_000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

export async function buildAlpacaInstrumentAndManifest(opts: {
  payload: AlpacaDownloadResponse;
  existingInstruments: Instrument[];
  existingDatasets: DatasetManifest[];
  forcedDatasetId?: string;
}): Promise<{ instrument: Instrument; manifest: DatasetManifest; bars: AlpacaDownloadResponse['bars'] }> {
  const res = opts.payload;
  const cleanSym = res.symbol.toUpperCase();
  const existing = opts.existingInstruments.find(
    (i) => i.symbol.toUpperCase() === cleanSym && (i.assetClass === 'equity' || i.assetClass === 'etf')
  );
  const isEtf = existing ? existing.assetClass === 'etf' : inferIsEquityEtf(cleanSym, res.assetFlags?.name);

  const instrument: Instrument = existing
    ? {
        ...existing,
        name: res.assetFlags?.name || existing.name,
        exchange: res.assetFlags?.exchange || existing.exchange,
        marginable: res.assetFlags?.marginable ?? existing.marginable,
        shortable: res.assetFlags?.shortable ?? existing.shortable,
        easyToBorrow: res.assetFlags?.easyToBorrow ?? existing.easyToBorrow,
        fractionable: res.assetFlags?.fractionable ?? existing.fractionable,
      }
    : {
        id: `inst-eq-${cleanSym.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
        symbol: cleanSym,
        root: cleanSym,
        name: res.assetFlags?.name || `${cleanSym} (${isEtf ? 'US ETF' : 'US Equity'})`,
        exchange: res.assetFlags?.exchange || 'ARCA/NASDAQ/NYSE',
        assetClass: isEtf ? 'etf' : 'equity',
        currency: 'USD',
        multiplier: 1,
        tickSize: 0.01,
        tickValue: 0.01,
        defaultCommissionPerSide: 0,
        defaultExchangeFeePerSide: 0,
        rthStartEt: '09:30',
        rthEndEt: '16:00',
        rollPolicy: 'None (cash equity / corporate actions tracked)',
        timezone: 'America/New_York',
        isEtf,
        marginable: res.assetFlags?.marginable ?? true,
        shortable: res.assetFlags?.shortable ?? true,
        easyToBorrow: res.assetFlags?.easyToBorrow ?? true,
        fractionable: res.assetFlags?.fractionable ?? false,
        borrowRateAnnualPct: res.assetFlags?.easyToBorrow === false ? 5.0 : 0,
      };

  const validation = validateBarsQuality(res.bars, res.timeframe, false);
  if (validation.bars.length === 0) {
    throw new Error(`Alpaca returned 0 valid bars for ${cleanSym} (${res.timeframe} · ${res.feed.toUpperCase()}).`);
  }

  const dsId = opts.forcedDatasetId || makeId('DS-EQ');
  const fingerprint = await computeDatasetFingerprint(
    validation.bars,
    `${dsId}|alpaca|${res.feed}|${res.adjustment}|${res.session}|${res.fileHash}`
  );
  const versionCount = opts.existingDatasets.filter(
    (d) => d.instrumentId === instrument.id && d.timeframe === res.timeframe
  ).length;
  const metaNote = buildAlpacaDatasetManifestNote({
    alpacaFeed: res.feed,
    alpacaAdjustment: res.adjustment,
    equitySession: res.session,
  });

  const manifest: DatasetManifest = {
    id: dsId,
    name: `${res.symbol} · ${res.timeframe} (Alpaca ${res.feed.toUpperCase()} · ${res.session})`,
    instrumentId: instrument.id,
    symbol: res.symbol,
    sourceType: 'imported',
    sourceLabel: `Alpaca Market Data · ${metaNote}`,
    provider: 'alpaca',
    alpacaFeed: res.feed,
    alpacaAdjustment: res.adjustment,
    equitySession: res.session,
    corporateActions: res.corporateActions,
    equityAssetFlags: res.assetFlags ?? undefined,
    downloadedAtUtc: res.downloadedAtUtc,
    fileHash: res.fileHash,
    sourceSchema: `stocks/bars ${res.timeframe}`,
    timeframe: res.timeframe,
    timezone: 'UTC',
    dateStartUtc: validation.bars[0].timestampUtc,
    dateEndUtc: validation.bars[validation.bars.length - 1].timestampUtc,
    rowCount: validation.bars.length,
    version: versionCount + 1,
    fingerprint,
    importedAtUtc: new Date().toISOString(),
    isContinuous: false,
    rollMethodology: `Corporate actions tracked (${res.corporateActions.length} event(s)); request adj=${res.adjustment}`,
    transformLog: [
      `Alpaca ${metaNote} · cache=${res.fromCache ? 'HIT' : 'MISS'} · SHA-256 ${shortHash(res.fileHash)}`,
      `Corporate actions stored: ${res.corporateActions.length} (splits & dividends).`,
      ...res.warnings,
      ...validation.transformLog,
    ],
    qualityReport: validation.report,
    status: res.errors.length > 0 || res.warnings.length > 0 ? 'flagged' : 'validated',
  };

  return { instrument, manifest, bars: validation.bars };
}

export async function fetchAndBuildAlpacaDataset(opts: {
  symbol: string;
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>;
  range?: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';
  startDate?: string;
  endDate?: string;
  feed?: AlpacaFeed;
  adjustment?: AlpacaAdjustment;
  session?: SessionType;
  forceRefresh?: boolean;
  existingInstruments: Instrument[];
  existingDatasets: DatasetManifest[];
  forcedDatasetId?: string;
}): Promise<{ payload: AlpacaDownloadResponse; instrument: Instrument; manifest: DatasetManifest; bars: AlpacaDownloadResponse['bars'] }> {
  const sym = opts.symbol.trim().toUpperCase();
  const dates =
    opts.startDate && opts.endDate
      ? { startDate: opts.startDate, endDate: opts.endDate }
      : rangeToStartEndDates(opts.range ?? (opts.timeframe === '1d' ? '1y' : '1mo'));

  const resp = await fetch('/api/alpaca/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      symbol: sym,
      startDate: dates.startDate,
      endDate: dates.endDate,
      timeframe: opts.timeframe,
      feed: opts.feed ?? 'sip',
      adjustment: opts.adjustment ?? 'raw',
      session: opts.session ?? 'RTH',
      forceRefresh: Boolean(opts.forceRefresh),
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `Alpaca download failed (HTTP ${resp.status})`);
  }
  const payload = data as AlpacaDownloadResponse;
  const built = await buildAlpacaInstrumentAndManifest({
    payload,
    existingInstruments: opts.existingInstruments,
    existingDatasets: opts.existingDatasets,
    forcedDatasetId: opts.forcedDatasetId,
  });
  return { payload, ...built };
}
