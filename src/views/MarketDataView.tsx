import React from 'react';
import { barsToCsv, downloadTextFile } from '../core/reportExporter';
import { DataSourcePullBar } from './data/DataSourcePullBar';
import { DataCatalogueTab } from './data/DataCatalogueTab';
import { DataCollectorTab } from './data/DataCollectorTab';
import { DataImportTab } from './data/DataImportTab';
import { DataInspectorTab } from './data/DataInspectorTab';
import { DataInstrumentsTab } from './data/DataInstrumentsTab';
import { DataTab, useMarketDataActions } from './data/useMarketDataActions';

const SAMPLE_CSV = `timestamp,open,high,low,close,volume
2026-11-02T14:30:00Z,5680.25,5684.50,5679.00,5683.25,14200
2026-11-02T14:45:00Z,5683.25,5686.00,5681.75,5685.50,11850
2026-11-02T15:00:00Z,5685.50,5687.25,5680.50,5681.25,10340
2026-11-02T15:15:00Z,5681.25,5683.00,5676.50,5678.00,12680
2026-11-02T15:30:00Z,5678.00,5682.75,5677.25,5681.50,9420
2026-11-02T15:45:00Z,5681.50,5685.25,5680.00,5684.75,8890`;

export const MarketDataView: React.FC = () => {
  const d = useMarketDataActions();
  const { ws } = d;

  return (
    <div className="space-y-3">
      <div className="pb-2 border-b border-[var(--t-border)]">
        <h1 className="text-[14px] font-bold uppercase tracking-[0.04em] text-[var(--t-accent)]">
          [DATA] Market Data &amp; Instrument Master
        </h1>
        <p className="text-[11px] font-num text-[var(--t-muted)] mt-0.5">
          Immutable versioned datasets, SHA-256 content fingerprints, non-silent quality validation, and live server proxy feed.
        </p>
      </div>

      <DataSourcePullBar
        dataSource={d.dataSource}
        onSelectSource={d.setDataSource}
        onOpenCsvWizard={() => d.setTab('import')}
        onSelectDatasetInspect={(datasetId) => {
          ws.setActiveDatasetId(datasetId);
          d.setTab('inspector');
        }}
        liveSymbol={d.liveSymbol}
        liveTf={d.liveTf}
        liveRange={d.liveRange}
        liveLoading={d.liveLoading}
        onSetLiveSymbol={d.setLiveSymbol}
        onSetLiveTf={d.setLiveTf}
        onSetLiveRange={d.setLiveRange}
        onPullLiveMarket={(e, s, t) => void d.handlePullLiveMarket(e, s, t)}
        onLoadVerified5m={() => void d.handleLoadVerified5m()}
      />

      <nav className="flex flex-wrap items-center gap-0 border border-[var(--t-border)] bg-[var(--t-titlebar)] w-fit" aria-label="Data sections">
        {([
          ['catalogue', 'CATALOGUE'],
          ['collector', `AUTO-COLLECTOR (${ws.autoCollectors.filter((c) => c.enabled).length})`],
          ['import', 'IMPORT CSV'],
          ['inspector', 'QUALITY INSPECTOR'],
          ['instruments', 'INSTRUMENTS'],
        ] as Array<[DataTab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => d.setTab(id)}
            className={`px-2.5 py-1.5 text-[10px] font-num font-bold uppercase tracking-[0.03em] border-r border-[var(--t-border)] last:border-r-0 cursor-pointer whitespace-nowrap ${
              d.tab === id
                ? 'bg-[var(--t-accent)] text-[var(--t-bg)]'
                : 'text-[var(--t-muted)] hover:text-[var(--t-text)] hover:bg-[var(--t-hover)]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {d.tab === 'collector' && (
        <DataCollectorTab
          colSymbol={d.colSymbol}
          colTf={d.colTf}
          colRange={d.colRange}
          colCadenceMin={d.colCadenceMin}
          colOpts={d.colOpts}
          autoCollectors={ws.autoCollectors}
          collectorLog={ws.collectorLog}
          collectorBusyId={ws.collectorBusyId}
          datasets={ws.meta.datasets}
          onSetColSymbol={d.setColSymbol}
          onSetColTf={d.setColTf}
          onSetColRange={d.setColRange}
          onSetColCadenceMin={d.setColCadenceMin}
          onUpdateColOpts={(patch) => d.setColOpts((prev) => ({ ...prev, ...patch }))}
          onArmCollector={(e) => void d.handleArmCollector(e)}
          onRunCollectorNow={(id) => void ws.runCollectorNow(id, false)}
          onToggleCollector={ws.toggleAutoCollector}
          onRemoveCollector={ws.removeAutoCollector}
          onInspectDataset={(id) => {
            ws.setActiveDatasetId(id);
            d.setTab('inspector');
          }}
          onClearLog={ws.clearCollectorLog}
        />
      )}

      {d.tab === 'catalogue' && (
        <DataCatalogueTab
          datasets={ws.meta.datasets}
          activeDatasetId={ws.activeDatasetId}
          onInspectDataset={(id) => {
            ws.setActiveDatasetId(id);
            d.setTab('inspector');
          }}
          onExportCsv={async (ds) => {
            const b = await ws.getBars(ds.id);
            downloadTextFile(`${ds.symbol}_${ds.timeframe}_${ds.id}.csv`, barsToCsv(b), 'text/csv');
          }}
          onDeleteDataset={async (id) => {
            const res = await ws.deleteDataset(id);
            if (!res.ok) ws.pushToast(res.reason || 'Cannot delete referenced dataset.', 'warning');
          }}
        />
      )}

      {d.tab === 'import' && (
        <DataImportTab
          sampleCsv={SAMPLE_CSV}
          rawText={d.rawText}
          parsed={d.parsed}
          importName={d.importName}
          importInstId={d.importInstId}
          importTf={d.importTf}
          dedupeSort={d.dedupeSort}
          rollNote={d.rollNote}
          mapping={d.mapping}
          instruments={ws.meta.instruments}
          previewValidation={d.previewValidation}
          onParseText={d.handleParseText}
          onFileUpload={d.handleFileUpload}
          onSetImportName={d.setImportName}
          onSetImportInstId={d.setImportInstId}
          onSetImportTf={d.setImportTf}
          onSetDedupeSort={d.setDedupeSort}
          onSetRollNote={d.setRollNote}
          onSetMapping={d.setMapping}
          onCommitImport={() => void d.handleCommitImport()}
        />
      )}

      {d.tab === 'inspector' &&
        (d.selectedDataset ? (
          <DataInspectorTab
            datasets={ws.meta.datasets}
            selectedDataset={d.selectedDataset}
            inspectorBars={d.inspectorBars}
            loadingBars={d.loadingBars}
            cleaningBusy={d.cleaningBusy}
            resampling={d.resampling}
            resampleTarget={d.resampleTarget}
            availableResampleTargets={d.availableResampleTargets}
            onlyFlagged={d.onlyFlagged}
            page={d.page}
            pageSize={30}
            onSelectDataset={ws.setActiveDatasetId}
            onCleanDataset={() => void d.handleCleanSelectedDataset()}
            onSetResampleTarget={d.setResampleTarget}
            onResampleDataset={() => void d.handleResampleDataset()}
            onToggleOnlyFlagged={d.setOnlyFlagged}
            onChangePage={d.setPage}
          />
        ) : (
          <div className="border border-[var(--t-border)] bg-[var(--t-panel)] p-6 text-center font-num text-[11px] text-[var(--t-muted)]">
            No dataset selected. Import a CSV or pull historical market data above to inspect bars and quality flags.
          </div>
        ))}

      {d.tab === 'instruments' && (
        <DataInstrumentsTab
          instruments={ws.meta.instruments}
          contracts={ws.meta.contracts}
          editingInst={d.editingInst}
          mt5FillBusy={d.mt5FillBusy}
          mt5FillWarnings={d.mt5FillWarnings}
          onSetEditingInst={d.setEditingInst}
          onSetMt5FillWarnings={d.setMt5FillWarnings}
          onFillFromMt5={() => void d.handleFillFromMt5()}
          onSaveInstrument={() => {
            if (!d.editingInst) return;
            ws.updateInstrument(d.editingInst);
            d.setEditingInst(null);
            d.setMt5FillWarnings([]);
          }}
        />
      )}
    </div>
  );
};
