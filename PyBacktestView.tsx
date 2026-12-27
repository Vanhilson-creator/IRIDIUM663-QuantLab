import React, { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext';
import { ALL_DESKS, Desk, deskOf } from '../core/deskScope';

const box = 'bg-[var(--t-titlebar)] border border-[var(--t-border)] px-2 py-1';
const floorFor = (sym: string) => (/XAU/i.test(sym) ? 0.3 : /JPY/i.test(sym) ? 0.01 : /[A-Z]{6}/i.test(sym) ? 0.0001 : 1);

/** Candles around one trade with entry, exit, stop and target. */
const TradeChart: React.FC<{ bars: any[]; t: any; plan: any[] }> = ({ bars, t, plan }) => {
  const a = bars.findIndex((b) => b.timestampUtc >= t.entryTimeUtc);
  let z = bars.findIndex((b) => b.timestampUtc >= t.exitTimeUtc);
  if (a < 0) return null;
  if (z < 0) z = bars.length - 1;
  const view = bars.slice(Math.max(0, a - 40), Math.min(bars.length, Math.max(z + 20, a + 40)));
  const p = [...plan].reverse().find((x) => x.t < t.entryTimeUtc);
  const dir = t.side === 'long' ? 1 : -1;
  const lines = [
    { label: 'entry', v: t.entryPrice, c: '#38BDF8' },
    { label: 'exit', v: t.exitPrice, c: '#FFD23F' },
    { label: 'stop', v: p?.sl ? t.entryPrice - dir * p.sl : null, c: '#FF3B5C' },
    { label: 'target', v: p?.tpPrice ?? (p?.tp ? t.entryPrice + dir * p.tp : null), c: '#00D26A' },
  ].filter((l) => l.v != null) as { label: string; v: number; c: string }[];
  const hi = Math.max(...view.map((b) => b.high), ...lines.map((l) => l.v));
  const lo = Math.min(...view.map((b) => b.low), ...lines.map((l) => l.v));
  const W = 1000, H = 340, step = (W - 90) / view.length;
  const y = (v: number) => 10 + ((hi - v) / (hi - lo || 1)) * (H - 30);
  const x = (time: string) => view.findIndex((b) => b.timestampUtc >= time) * step + step / 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full border border-[var(--t-border)]">
      {view.map((b, i) => {
        const c = b.close >= b.open ? '#00D26A' : '#FF3B5C';
        return (
          <g key={b.timestampUtc} stroke={c} fill={c}>
            <line x1={i * step + step / 2} x2={i * step + step / 2} y1={y(b.high)} y2={y(b.low)} />
            <rect x={i * step + step * 0.15} width={step * 0.7} y={y(Math.max(b.open, b.close))} height={Math.max(1, Math.abs(y(b.open) - y(b.close)))} />
          </g>
        );
      })}
      {lines.map((l, i) => (
        <g key={l.label}>
          <line x1={0} x2={W - 90} y1={y(l.v)} y2={y(l.v)} stroke={l.c} strokeDasharray="5 4" />
          <text x={W - 86} y={y(l.v) + 4 + (lines.slice(0, i).some((o) => Math.abs(y(o.v) - y(l.v)) < 12) ? 13 : 0)} fill={l.c} fontSize={11}>{l.label} {Number(l.v.toFixed(5))}</text>
        </g>
      ))}
      {[t.entryTimeUtc, t.exitTimeUtc].map((time, i) => <line key={i} x1={x(time)} x2={x(time)} y1={0} y2={H - 18} stroke={i ? '#FFD23F' : '#38BDF8'} opacity={0.5} />)}
      <text x={4} y={H - 5} fill="#7D8A9C" fontSize={11}>{view[0].timestampUtc.slice(0, 16)} to {view[view.length - 1].timestampUtc.slice(0, 16)} UTC</text>
    </svg>
  );
};

export const PyBacktestView: React.FC<{ desk: Desk }> = ({ desk }) => {
  const { meta, executeBacktest, getBars, getArtifacts, activeJob } = useWorkspace();
  const mine = meta.strategies.filter((s: any) => s.versions[0]?.python);
  const onDesk = meta.datasets.filter((d) => deskOf({ datasetId: d.id }, meta) === desk);
  const datasets = onDesk.length && ALL_DESKS.includes(desk) ? onDesk : meta.datasets;
  const [sid, setSid] = useState(() => localStorage.getItem('iridium663_bt_strategy') ?? '');
  const [dsId, setDsId] = useState('');
  const strategy: any = mine.find((s) => s.id === sid) ?? mine[0];
  const version = strategy?.versions[0];
  const dataset = datasets.find((d) => d.id === dsId) ?? datasets[0];
  const instrument = meta.instruments.find((i) => i.id === dataset?.instrumentId);

  const [bars, setBars] = useState<any[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [capital, setCapital] = useState(meta.settings.defaultInitialCapital);
  const [commission, setCommission] = useState(0);
  const [slippage, setSlippage] = useState(1);
  const [spread, setSpread] = useState(0);
  const [runId, setRunId] = useState('');
  const [cmpId, setCmpId] = useState('');
  const [trades, setTrades] = useState<any[]>([]);
  const [curve, setCurve] = useState<any[]>([]);
  const [picked, setPicked] = useState<any>(null);

  // Costs follow the instrument so one market never runs on another's numbers.
  useEffect(() => {
    if (!instrument) return;
    setCommission(instrument.defaultCommissionPerSide + (instrument.defaultExchangeFeePerSide ?? 0));
    setSpread(instrument.assetClass === 'cfd' ? floorFor(instrument.symbol) : 0);
  }, [instrument?.id]);
  useEffect(() => {
    setBars([]); setFrom(''); setTo('');
    if (dataset) getBars(dataset.id).then(setBars);
  }, [dataset?.id]);

  const runs = meta.runs.filter((r: any) => r.py);
  const run: any = runs.find((r) => r.id === runId) ?? runs[0];
  const other: any = runs.find((r) => r.id === cmpId);
  useEffect(() => {
    setPicked(null); setTrades([]); setCurve([]);
    if (!run) return;
    getArtifacts(run.id).then((a: any) => {
      setTrades(a?.trades ?? []);
      const e = a?.equityCurve ?? [];
      const k = Math.ceil(e.length / 600) || 1;
      setCurve(e.filter((_: any, i: number) => i % k === 0).map((p: any) => ({ d: p.timestampUtc.slice(0, 10), equity: p.equity ?? p.cash + p.unrealisedPnl })));
    });
  }, [run?.id]);
  const [runBars, setRunBars] = useState<any[]>([]);
  useEffect(() => { if (run) getBars(run.datasetId).then(setRunBars); }, [run?.id]);

  const holdoutStart = bars[bars.length - Math.floor(bars.length * 0.2)]?.timestampUtc?.slice(0, 10);

  const launch = async () => {
    if (!strategy || !dataset || !instrument || !bars.length) return;
    const res = await executeBacktest({
      strategyId: strategy.id, strategyVersionId: version.id, datasetId: dataset.id, instrumentId: instrument.id,
      startDateUtc: from ? `${from}T00:00:00.000Z` : bars[0].timestampUtc,
      endDateUtc: to ? `${to}T23:59:59.999Z` : bars[bars.length - 1].timestampUtc,
      params: {}, initialCapital: capital, positionSize: version.python.m.qty, executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first', commissionPerSide: commission, exchangeFeePerSide: 0, slippageTicks: slippage,
      maxDailyLoss: 0, maxTradesPerDay: 0, sessionFilter: 'ALL', riskFreeRatePct: 0, randomSeed: 663,
      ...(instrument.assetClass === 'cfd' ? { spreadSource: 'floor' as const, spreadFloor: spread } : {}),
    });
    if (res) setRunId(res.id);
  };

  const m = version?.python.m;
  const num = (label: string, v: number, set: (n: number) => void) => (
    <label>{label}<input type="number" step="any" value={v} onChange={(e) => set(Number(e.target.value))} className={`${box} w-24 ml-1`} /></label>
  );
  const n2 = (v: any) => (typeof v === 'number' && isFinite(v) ? v.toFixed(2) : '—');
  const stats = (r: any) => {
    const x = r.metrics;
    return [['Net $', n2(x.netPnl)], ['Trades', x.tradeCount], ['Win %', n2(x.winRatePct)], ['Profit factor', n2(x.profitFactor)],
      ['Avg R', n2(x.avgRMultiple)], ['Max drawdown $', n2(x.maxDrawdownAbs)]] as [string, any][];
  };

  if (!mine.length) return <div className="p-4">Save a Python strategy in the Strategy tab first.</div>;

  return (
    <div className="p-2 space-y-2 text-[12px]">
      <div className="flex flex-wrap gap-2 items-center">
        <select value={strategy.id} onChange={(e) => setSid(e.target.value)} className={box}>
          {mine.map((s: any) => <option key={s.id} value={s.id}>{s.name} (v{s.versions[0].version})</option>)}
        </select>
        <select value={dataset?.id} onChange={(e) => setDsId(e.target.value)} className={box}>
          {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={box} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={box} /></label>
        {num('Capital', capital, setCapital)}
        {num('Commission/side', commission, setCommission)}
        {num('Slippage ticks', slippage, setSlippage)}
        {instrument?.assetClass === 'cfd' && num('Spread floor', spread, setSpread)}
        <button onClick={launch} disabled={!!activeJob || !bars.length} className="bg-[#FF9F1C] text-black font-bold px-8 py-1">{activeJob ? 'Running…' : 'Run'}</button>
      </div>
      <div className="opacity-70">
        {m.sizing === 'risk' ? `Risk ${m.risk} ${m.riskUnit}` : `Quantity ${m.qty}`} · stop {m.stopUnit === 'code' ? 'from code' : `${m.stop} ${m.stopUnit}`} · target {m.targetUnit === 'code' ? 'from code' : `${m.target} ${m.targetUnit}`} · max trades/day {m.maxTrades || 'off'} · daily loss {m.dayLoss || 'off'}
        {holdoutStart && ` · holdout from ${holdoutStart} is sealed`}
      </div>
      {run && (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <span>Run</span>
            <select value={run.id} onChange={(e) => setRunId(e.target.value)} className={box}>
              {runs.map((r: any) => <option key={r.id} value={r.id}>{r.strategyName} v{r.strategyVersion} · {r.symbol} · {r.id}</option>)}
            </select>
            <span>Compare with</span>
            <select value={cmpId} onChange={(e) => setCmpId(e.target.value)} className={box}>
              <option value="">none</option>
              {runs.filter((r: any) => r.id !== run.id).map((r: any) => <option key={r.id} value={r.id}>{r.strategyName} v{r.strategyVersion} · {r.symbol} · {r.id}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-3 lg:grid-cols-6 gap-2">
            {stats(run).map(([k, v], i) => (
              <div key={k} className={box}>
                <div className="opacity-60">{k}</div>
                <div className="text-[18px] font-bold">{v}</div>
                {other && <div className="opacity-60">vs {stats(other)[i][1]}</div>}
              </div>
            ))}
          </div>
          {run.metrics.tradeCount < 30 && <div className="text-[#FFD23F]">Fewer than 30 trades: too few to judge.</div>}
          {run.metrics.warnings?.map((w: string) => <div key={w} className="text-[#FFD23F]">{w}</div>)}
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={curve}>
                <CartesianGrid stroke="#252D39" strokeDasharray="3 3" />
                <XAxis dataKey="d" minTickGap={60} />
                <YAxis domain={['auto', 'auto']} width={70} />
                <Tooltip contentStyle={{ background: '#07090C' }} />
                <Line dataKey="equity" stroke="#FF9F1C" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {picked ? <TradeChart bars={runBars} t={picked} plan={run.py.plan} /> : <div className="opacity-60">Click a trade to see it on the chart.</div>}
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-right">
              <thead><tr><th>Entry (UTC)</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Exit reason</th><th>R</th><th>Net $</th></tr></thead>
              <tbody>
                {trades.slice(0, 1000).map((t) => (
                  <tr key={t.id} onClick={() => setPicked(t)} className={`cursor-pointer ${picked?.id === t.id ? 'bg-[#252D39]' : ''}`}>
                    <td>{t.entryTimeUtc.slice(0, 16).replace('T', ' ')}</td><td>{t.side}</td><td>{t.quantity}</td><td>{t.entryPrice}</td><td>{t.exitPrice}</td><td>{t.exitReason}</td><td>{n2(t.rMultiple)}</td><td>{n2(t.netPnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!!run.py.logs.length && <pre className={`${box} max-h-40 overflow-auto`}>{run.py.logs.join('\n')}</pre>}
          <details><summary>Code used for this run</summary><pre className={`${box} overflow-auto`}>{run.py.code}</pre></details>
        </>
      )}
    </div>
  );
};
