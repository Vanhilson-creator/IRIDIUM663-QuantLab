import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  buildBarsFromMappedCsv,
  ColumnMapping,
  computeDatasetFingerprint,
  CsvParseResult,
  parseDelimitedText,
  resampleBars,
  validateBarsQuality,
} from '../../core/dataEngine';
import {
  fetchMt5SymbolInfo,
  Mt5ApiError,
  prefillCfdInstrumentFromMt5Info,
} from '../../core/cfdDataEngine';
import {
  cleanAndRepairBars,
  CleaningOptions,
  DEFAULT_CLEANING_OPTIONS,
} from '../../core/dataHygiene';
import { fetchRealMarketDataset, loadVerified5mFuturesSnapshot } from '../../core/quantDiagnostics';
import { Bar, Instrument, Timeframe } from '../../types/quant';
import { makeId, shortHash, timeframeToMs } from '../../core/math';
import { DataSourceId, LiveRange } from './DataSourcePullBar';

export type DataTab = 'catalogue' | 'collector' | 'import' | 'inspector' | 'instruments';

export function useMarketDataActions() {
  const ws = useWorkspace();
  const {
    meta,
    activeDatasetId,
    setActiveDatasetId,
    getBars,
    addDataset,
    upsertDataset,
    pushToast,
    addAutoCollector,
    runCollectorNow,
  } = ws;

  const [tab, setTab] = useState<DataTab>('catalogue');
  const [dataSource, setDataSource] = useState<DataSourceId>('yahoo');
  const [inspectorBars, setInspectorBars] = useState<Bar[]>([]);
  const [loadingBars, setLoadingBars] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [page, setPage] = useState(0);

  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<CsvParseResult | null>(null);
  const [importName, setImportName] = useState('Imported Futures Dataset');
  const [importInstId, setImportInstId] = useState(meta.instruments[0]?.id || 'inst-mes');
  const [importTf, setImportTf] = useState<Timeframe>('15m');
  const [dedupeSort, setDedupeSort] = useState(true);
  const [rollNote, setRollNote] = useState('Single contract / user-verified CSV');
  const [mapping, setMapping] = useState<ColumnMapping>({
    timestampCol: 0, openCol: 1, highCol: 2, lowCol: 3, closeCol: 4, volumeCol: 5, bidCol: -1, askCol: -1, sourceTimezone: 'UTC',
  });

  const [editingInst, setEditingInst] = useState<Instrument | null>(null);
  const [mt5FillBusy, setMt5FillBusy] = useState(false);
  const [mt5FillWarnings, setMt5FillWarnings] = useState<string[]>([]);
  const [resampleTarget, setResampleTarget] = useState<Timeframe>('1h');
  const [resampling, setResampling] = useState(false);

  const [liveSymbol, setLiveSymbol] = useState('ES=F');
  const [liveTf, setLiveTf] = useState<Timeframe>('5m');
  const [liveRange, setLiveRange] = useState<LiveRange>('60d');
  const [liveLoading, setLiveLoading] = useState(false);

  const [colSymbol, setColSymbol] = useState('ES=F');
  const [colTf, setColTf] = useState<'5m' | '15m' | '1h' | '1d'>('5m');
  const [colRange, setColRange] = useState<LiveRange>('60d');
  const [colCadenceMin, setColCadenceMin] = useState<number>(15);
  const [colOpts, setColOpts] = useState<CleaningOptions>({ ...DEFAULT_CLEANING_OPTIONS });
  const [cleaningBusy, setCleaningBusy] = useState(false);

  const selectedDataset = meta.datasets.find((d) => d.id === activeDatasetId) || meta.datasets[0];

  const availableResampleTargets = useMemo<Timeframe[]>(() => {
    if (!selectedDataset) return [];
    const curMs = timeframeToMs(selectedDataset.timeframe);
    return (['5m', '15m', '1h', '1d'] as Timeframe[]).filter((tf) => timeframeToMs(tf) > curMs);
  }, [selectedDataset]);

  useEffect(() => {
    if (availableResampleTargets.length > 0 && !availableResampleTargets.includes(resampleTarget)) {
      setResampleTarget(availableResampleTargets[0]);
    }
  }, [availableResampleTargets, resampleTarget]);

  useEffect(() => {
    let mounted = true;
    if (!selectedDataset) return;
    setLoadingBars(true);
    getBars(selectedDataset.id).then((b) => {
      if (mounted) {
        setInspectorBars(b);
        setLoadingBars(false);
        setPage(0);
      }
    });
    return () => {
      mounted = false;
    };
  }, [selectedDataset, getBars]);

  const previewValidation = useMemo(() => {
    if (!parsed || parsed.rows.length === 0) return null;
    const inst = meta.instruments.find((i) => i.id === importInstId) || meta.instruments[0];
    return validateBarsQuality(buildBarsFromMappedCsv(parsed, mapping, inst), importTf, dedupeSort);
  }, [parsed, mapping, importInstId, importTf, dedupeSort, meta.instruments]);

  const handleFillFromMt5 = async () => {
    if (!editingInst) return;
    setMt5FillBusy(true);
    setMt5FillWarnings([]);
    try {
      const info = await fetchMt5SymbolInfo(editingInst.symbol);
      const { instrument, warnings } = prefillCfdInstrumentFromMt5Info(editingInst, info, editingInst.currency || 'USD');
      setEditingInst(instrument);
      setMt5FillWarnings(warnings);
      pushToast(`Prefilled ${info.symbol} from MT5 (broker-reported, verify before simulating).`, 'info');
    } catch (err) {
      const msg = err instanceof Mt5ApiError ? `${err.code}: ${err.message}` : 'MT5 Bridge unreachable — run the app locally on the same PC as MT5.';
      setMt5FillWarnings([msg]);
      pushToast(msg, 'error');
    } finally {
      setMt5FillBusy(false);
    }
  };

  const handlePullLiveMarket = async (e?: React.FormEvent, symOverride?: string, tfOverride?: Timeframe) => {
    if (e) e.preventDefault();
    const sym = (symOverride || liveSymbol).trim().toUpperCase();
    const tf = tfOverride || liveTf;
    if (!sym) return;
    setLiveLoading(true);
    try {
      const { manifest, bars, exchangeName } = await fetchRealMarketDataset({
        symbol: sym,
        interval: tf,
        range: tf === '1d' && liveRange === '1mo' ? '1y' : liveRange,
        instruments: meta.instruments,
        existingDatasets: meta.datasets,
      });
      await addDataset(manifest, bars);
      setActiveDatasetId(manifest.id);
      setTab('inspector');
      pushToast(`LIVE IMPORTED: ${sym} (${bars.length} ${tf} bars · ${exchangeName})`, 'success');
    } catch (err) {
      pushToast(`LIVE FETCH ERROR (${sym}): ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setLiveLoading(false);
    }
  };

  const handleLoadVerified5m = async () => {
    setLiveLoading(true);
    try {
      let lastId = '';
      let totalLoaded = 0;
      for (const sym of ['MES=F', 'ES=F'] as const) {
        const { manifest, bars } = await loadVerified5mFuturesSnapshot(sym, meta.instruments);
        await upsertDataset(manifest, bars, true);
        lastId = manifest.id;
        totalLoaded += bars.length;
      }
      if (lastId) setActiveDatasetId(lastId);
      setTab('inspector');
      pushToast(`LOADED VERIFIED 60D 5M ES=F & MES=F (${totalLoaded.toLocaleString()} clean bars total).`, 'success');
    } catch (err) {
      pushToast(`Snapshot load error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setLiveLoading(false);
    }
  };

  const handleArmCollector = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = colSymbol.trim().toUpperCase();
    if (!sym) return;
    const job = addAutoCollector({ symbol: sym, interval: colTf, range: colRange, cadenceMin: colCadenceMin, cleaningOptions: { ...colOpts } });
    await runCollectorNow(job.id, false);
  };

  const handleCleanSelectedDataset = async () => {
    if (!selectedDataset) return;
    setCleaningBusy(true);
    try {
      const rawBars = await getBars(selectedDataset.id);
      if (rawBars.length === 0) return pushToast('Dataset has no bars loaded to clean.', 'error');
      const res = cleanAndRepairBars(rawBars, selectedDataset.timeframe, colOpts, Date.now());
      const fp = await computeDatasetFingerprint(res.bars, `${selectedDataset.id}|cleaned|${res.bars.length}|${Date.now()}`);
      await upsertDataset(
        {
          ...selectedDataset,
          rowCount: res.bars.length,
          dateStartUtc: res.bars[0]?.timestampUtc || selectedDataset.dateStartUtc,
          dateEndUtc: res.bars[res.bars.length - 1]?.timestampUtc || selectedDataset.dateEndUtc,
          version: selectedDataset.version + 1,
          fingerprint: fp,
          qualityReport: res.report,
          suspectSpikeCount: res.stats.spikesFlagged,
          suspectSpikeTimestamps: res.stats.suspectSpikeTimestamps,
          status: (res.report.qualityScore >= 85 ? 'validated' : 'flagged') as 'validated' | 'flagged',
          transformLog: [...res.transformLog, ...selectedDataset.transformLog.slice(0, 8)],
        },
        res.bars,
        true
      );
      setInspectorBars(res.bars);
      pushToast(`CLEANED ${selectedDataset.symbol}: Q${res.stats.beforeScore} → Q${res.stats.afterScore}/100 (${res.stats.duplicatesRemoved} dupes, ${res.stats.spikesFlagged} spikes flagged, ${res.stats.spikesRepaired} repaired, ${res.stats.ohlcClamped} OHLC clamped, ${res.stats.invalidDropped} dropped)`, 'success');
    } catch (err) {
      pushToast(`Clean failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setCleaningBusy(false);
    }
  };

  const handleResampleDataset = async () => {
    if (!selectedDataset || inspectorBars.length === 0 || availableResampleTargets.length === 0) return;
    const inst = meta.instruments.find((i) => i.id === selectedDataset.instrumentId) || meta.instruments[0];
    setResampling(true);
    try {
      const resampled = resampleBars(inspectorBars, resampleTarget, inst);
      if (resampled.length === 0) return pushToast('Resampling produced 0 bars.', 'error');
      const { bars: cleanBars, report, transformLog } = validateBarsQuality(resampled, resampleTarget, true);
      const id = makeId('DS');
      const fingerprint = await computeDatasetFingerprint(cleanBars, `${id}|${inst.symbol}|${resampleTarget}`);
      const sameSymCount = meta.datasets.filter((d) => d.instrumentId === inst.id && d.timeframe === resampleTarget).length;
      await addDataset(
        {
          id,
          name: `${selectedDataset.symbol} Resampled · ${resampleTarget} (from ${selectedDataset.timeframe})`,
          instrumentId: inst.id,
          symbol: inst.symbol,
          sourceType: selectedDataset.sourceType,
          provider: selectedDataset.provider ?? (selectedDataset.sourceType === 'synthetic' ? 'synthetic' : undefined),
          datasetCode: selectedDataset.datasetCode,
          contractSymbol: selectedDataset.contractSymbol,
          rollRule: selectedDataset.rollRule ?? selectedDataset.rollMethodology,
          rollEvents: selectedDataset.rollEvents,
          downloadedAtUtc: selectedDataset.downloadedAtUtc ?? selectedDataset.importedAtUtc,
          fileHash: selectedDataset.fileHash ?? selectedDataset.fingerprint,
          sourceLabel: `Resampled from ${selectedDataset.id} (${selectedDataset.timeframe} → ${resampleTarget} UTC)`,
          timeframe: resampleTarget,
          timezone: 'UTC',
          dateStartUtc: cleanBars[0].timestampUtc,
          dateEndUtc: cleanBars[cleanBars.length - 1].timestampUtc,
          rowCount: cleanBars.length,
          version: sameSymCount + 1,
          fingerprint,
          importedAtUtc: new Date().toISOString(),
          isContinuous: selectedDataset.isContinuous,
          rollMethodology: selectedDataset.rollMethodology,
          transformLog: [`Resampled from immutable parent ${selectedDataset.id} (SHA ${shortHash(selectedDataset.fingerprint)}): ${selectedDataset.timeframe} → ${resampleTarget}.`, ...transformLog],
          qualityReport: report,
          status: report.qualityScore >= 90 ? 'validated' : 'flagged',
        },
        cleanBars
      );
    } finally {
      setResampling(false);
    }
  };

  const handleParseText = (txt: string, fileName?: string) => {
    setRawText(txt);
    const res = parseDelimitedText(txt);
    setParsed(res);
    if (fileName) setImportName(fileName.replace(/\.(csv|tsv|txt)$/i, ''));
    if (res.headers.length > 0) {
      const findCol = (pats: RegExp[]) => res.headers.findIndex((h) => pats.some((p) => p.test(h.toLowerCase())));
      setMapping((prev) => ({
        ...prev,
        timestampCol: Math.max(0, findCol([/time/, /date/, /ts/])),
        openCol: Math.max(0, findCol([/^o$/, /open/])),
        highCol: Math.max(0, findCol([/^h$/, /high/])),
        lowCol: Math.max(0, findCol([/^l$/, /low/])),
        closeCol: Math.max(0, findCol([/^c$/, /close/, /last/])),
        volumeCol: Math.max(0, findCol([/^v$/, /vol/])),
        bidCol: findCol([/bid/]),
        askCol: findCol([/ask/]),
      }));
    }
  };

  const handleFileUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        handleParseText(reader.result, file.name);
        pushToast(`Parsed ${file.name}. Verify column mapping before importing.`, 'info');
      }
    };
    reader.readAsText(file);
  };

  const handleCommitImport = async () => {
    if (!previewValidation || previewValidation.bars.length === 0) return pushToast('No valid OHLCV rows to import.', 'error');
    const inst = meta.instruments.find((i) => i.id === importInstId)!;
    const id = makeId('DS');
    const fingerprint = await computeDatasetFingerprint(previewValidation.bars, `${id}|${inst.symbol}|${importTf}`);
    const sameSymCount = meta.datasets.filter((d) => d.instrumentId === inst.id && d.timeframe === importTf).length;
    await addDataset(
      {
        id,
        name: importName.trim() || `${inst.symbol} Imported ${importTf}`,
        instrumentId: inst.id,
        symbol: inst.symbol,
        sourceType: 'imported',
        provider: 'csv-mt5',
        contractSymbol: `${inst.root} (CSV)`,
        rollRule: rollNote,
        downloadedAtUtc: new Date().toISOString(),
        fileHash: fingerprint,
        sourceLabel: `User CSV import (${mapping.sourceTimezone} → UTC canonical)`,
        timeframe: importTf,
        timezone: 'UTC',
        dateStartUtc: previewValidation.bars[0].timestampUtc,
        dateEndUtc: previewValidation.bars[previewValidation.bars.length - 1].timestampUtc,
        rowCount: previewValidation.bars.length,
        version: sameSymCount + 1,
        fingerprint,
        importedAtUtc: new Date().toISOString(),
        isContinuous: false,
        rollMethodology: rollNote,
        transformLog: previewValidation.transformLog,
        qualityReport: previewValidation.report,
        status: previewValidation.report.qualityScore >= 90 ? 'validated' : 'flagged',
      },
      previewValidation.bars
    );
    setTab('inspector');
  };

  return {
    ws, tab, setTab, dataSource, setDataSource, inspectorBars, loadingBars, onlyFlagged, setOnlyFlagged, page, setPage,
    rawText, parsed, importName, setImportName, importInstId, setImportInstId, importTf, setImportTf, dedupeSort, setDedupeSort,
    rollNote, setRollNote, mapping, setMapping, editingInst, setEditingInst, mt5FillBusy, mt5FillWarnings, setMt5FillWarnings,
    resampleTarget, setResampleTarget, resampling, liveSymbol, setLiveSymbol, liveTf, setLiveTf, liveRange, setLiveRange, liveLoading,
    colSymbol, setColSymbol, colTf, setColTf, colRange, setColRange, colCadenceMin, setColCadenceMin, colOpts, setColOpts, cleaningBusy,
    selectedDataset, availableResampleTargets, previewValidation,
    handleFillFromMt5, handlePullLiveMarket, handleLoadVerified5m, handleArmCollector, handleCleanSelectedDataset,
    handleResampleDataset, handleParseText, handleFileUpload, handleCommitImport,
  };
}
