import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import { formatUtcShort } from '../../core/math';
import { ScanAlertRow, SHADOW_TICKERS } from './paperShared';

interface PaperScanModeProps {
  strategyCount: number;
  scanInterval: '5m' | '15m' | '1h';
  scanRunning: boolean;
  scanAuto: boolean;
  scanRows: ScanAlertRow[];
  scanUpdatedUtc: string;
  scanError: string | null;
  onIntervalChange: (val: '5m' | '15m' | '1h') => void;
  onRunScan: () => void;
  onToggleAuto: () => void;
  onSelectShadow: (row: ScanAlertRow) => void;
}

export const PaperScanMode: React.FC<PaperScanModeProps> = ({
  strategyCount,
  scanInterval,
  scanRunning,
  scanAuto,
  scanRows,
  scanUpdatedUtc,
  scanError,
  onIntervalChange,
  onRunScan,
  onToggleAuto,
  onSelectShadow,
}) => {
  const activeSignals = scanRows.filter(
    (r) => r.signal === 'BUY' || r.signal === 'SELL' || r.signal === 'FLAT'
  ).length;
  const clearedCount = scanRows.filter((r) => r.gateway === 'ALLOW').length;
  const trendingCount = new Set(
    scanRows.filter((r) => r.regime === 'TREND').map((r) => r.symbol)
  ).size;

  return (
    <div className="space-y-2.5">
      <Panel
        code="SCAN"
        title={`Multi-Symbol Signal Scanner · ${strategyCount} Strategies × ${SHADOW_TICKERS.length} Watchlist Tickers`}
        headerRight={
          <span className="font-num text-[10px] text-[var(--t-muted)]">
            UPDATED: {scanUpdatedUtc === '—' ? '—' : formatUtcShort(scanUpdatedUtc)}
          </span>
        }
        bodyClassName="space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-num">
            <span className="text-[var(--t-cyan)] font-bold">INTERVAL:</span>
            <select
              value={scanInterval}
              onChange={(e) => onIntervalChange(e.target.value as '5m' | '15m' | '1h')}
              className="term-input"
            >
              <option value="5m">5m closed bars</option>
              <option value="15m">15m closed bars</option>
              <option value="1h">1h closed bars</option>
            </select>
            <span className="text-[var(--t-muted)] ml-2">
              TICKERS: {SHADOW_TICKERS.join(' · ')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={scanRunning}
              onClick={onRunScan}
              className="term-btn-primary flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-num font-bold disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" />
              {scanRunning ? 'SCANNING...' : 'SCAN ALL <GO>'}
            </button>
            <button
              type="button"
              onClick={onToggleAuto}
              className={`px-2.5 py-1.5 text-[10px] font-num font-bold border cursor-pointer ${
                scanAuto
                  ? 'bg-[var(--t-gain)] text-[#000000] border-[var(--t-gain)]'
                  : 'bg-[var(--t-bg)] text-[var(--t-muted)] border-[var(--t-border)] hover:border-[var(--t-accent)]'
              }`}
            >
              {scanAuto ? '60S AUTO ON' : 'AUTO 60S'}
            </button>
          </div>
        </div>

        {scanError && (
          <div className="px-2.5 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[var(--t-warn)] font-num text-[11px]">
            {scanError}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num tabular-nums">
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[10px] text-[var(--t-accent)] uppercase">Pairs Scanned</div>
          <div className="text-[16px] font-bold text-[var(--t-text)] mt-0.5">{scanRows.length}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[10px] text-[var(--t-accent)] uppercase">Active Signals</div>
          <div className="text-[16px] font-bold text-[var(--t-accent)] mt-0.5">{activeSignals}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[10px] text-[var(--t-accent)] uppercase">Gateway Cleared</div>
          <div className="text-[16px] font-bold text-[var(--t-gain)] mt-0.5">{clearedCount}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[10px] text-[var(--t-accent)] uppercase">
            Trending Tickers (KER≥0.45)
          </div>
          <div className="text-[16px] font-bold text-[var(--t-cyan)] mt-0.5">{trendingCount}</div>
        </div>
      </div>

      <Panel
        code="ALERTS"
        title="Actionable Risk-Gated Signal Blotter"
        headerRight={
          <span className="font-num text-[10px] text-[var(--t-muted)]">
            SORTED BY SIGNAL PRIORITY &amp; KER-14
          </span>
        }
        bodyClassName="p-0"
      >
        {scanRows.length === 0 ? (
          <div className="p-3">
            <SmallSampleBanner
              count={0}
              minRecommended={1}
              insufficient
              reason="No live scan executed yet. Click SCAN ALL <GO> to evaluate saved strategies across delayed watchlist feeds."
            />
          </div>
        ) : (
          <div className="max-h-[420px] overflow-y-auto">
            <table className="term-table font-num text-[11px] tabular-nums">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Strategy</th>
                  <th className="text-right">Close</th>
                  <th>Regime (KER)</th>
                  <th>Signal</th>
                  <th>Gate</th>
                  <th>Last Bar UTC</th>
                  <th>Detail</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {scanRows.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.signal === 'BUY' || row.signal === 'SELL'
                        ? 'bg-[var(--t-panel-alt)]'
                        : ''
                    }
                  >
                    <td className="text-[var(--t-accent)] font-bold">
                      {row.symbol} {row.interval}
                    </td>
                    <td className="text-[var(--t-text)]">{row.strategyName}</td>
                    <td className="text-right text-[var(--t-text)]">{row.close.toFixed(2)}</td>
                    <td
                      className={
                        row.regime === 'TREND'
                          ? 'text-[var(--t-gain)]'
                          : row.regime === 'CHOP'
                          ? 'text-[var(--t-warn)]'
                          : 'text-[var(--t-muted)]'
                      }
                    >
                      {row.regime} ({row.ker14.toFixed(2)})
                    </td>
                    <td
                      className={`font-bold ${
                        row.signal === 'BUY'
                          ? 'text-[var(--t-gain)]'
                          : row.signal === 'SELL'
                          ? 'text-[var(--t-loss)]'
                          : row.signal === 'FLAT'
                          ? 'text-[var(--t-accent)]'
                          : 'text-[var(--t-dim)]'
                      }`}
                    >
                      {row.signal}
                    </td>
                    <td
                      className={
                        row.gateway === 'ALLOW'
                          ? 'text-[var(--t-gain)] font-bold'
                          : row.gateway === 'BLOCK'
                          ? 'text-[var(--t-loss)] font-bold'
                          : 'text-[var(--t-dim)]'
                      }
                    >
                      {row.gateway}
                    </td>
                    <td className="text-[var(--t-muted)] whitespace-nowrap">
                      {formatUtcShort(row.barTimeUtc)}
                    </td>
                    <td className="text-[var(--t-muted)] max-w-[240px] truncate" title={row.reason}>
                      {row.reason}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => onSelectShadow(row)}
                        className="text-[10px] font-bold text-[var(--t-cyan)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        SHADOW →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
};
