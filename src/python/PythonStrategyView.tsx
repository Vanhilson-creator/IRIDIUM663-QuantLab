import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';

const BLANK = `class Strategy:
    def on_start(self, ctx):
        pass

    def on_bar(self, ctx):
        # ctx.bar, ctx.prev, ctx.position, ctx.ema(20), ctx.atr(14), ctx.highest(20)
        # ctx.buy(stop=price, target=price)   ctx.sell(...)   ctx.close()
        pass
`;
const M: Record<string, any> = {
  sizing: 'fixed', qty: 1, risk: 1, riskUnit: 'pct', maxQty: 10, stop: 0, stopUnit: 'code',
  target: 2, targetUnit: 'r', be: 0, beUnit: 'r', trail: 0, trailStart: 0, trailUnit: 'points',
  maxTrades: 0, dayTarget: 0, dayTargetUnit: 'usd', dayLoss: 0, dayLossUnit: 'usd',
  capital: 50000, commission: 0, slippage: 1, spreadFloor: 0.0001,
};
const DRAFT = 'iridium663_py_draft_v1';
const draft = (): any => {
  try { return JSON.parse(localStorage.getItem(DRAFT) || '{}'); } catch { return {}; }
};
const UNITS: Record<string, string> = { usd: 'USD', pct: '% capital', points: 'price points', r: 'R', code: 'from code' };
const box = 'bg-[var(--t-titlebar)] border border-[var(--t-border)] px-2 py-1';

export const PythonStrategyView: React.FC = () => {
  const { meta, savePythonStrategy } = useWorkspace();
  const [name, setName] = useState<string>(() => draft().name ?? 'My strategy');
  const [code, setCode] = useState<string>(() => draft().code ?? BLANK);
  const [m, setM] = useState<typeof M>(() => ({ ...M, ...draft().m }));
  const mine = meta.strategies.filter((s: any) => s.versions[0]?.python);

  // Every edit is kept, so leaving the tab loses nothing.
  useEffect(() => {
    try { localStorage.setItem(DRAFT, JSON.stringify({ name, code, m })); } catch { /* storage full */ }
  }, [name, code, m]);

  // Strategies saved by the previous version of this screen; open one and save it again.
  const old: Record<string, { code: string; m: typeof M }> = (() => {
    try { return JSON.parse(localStorage.getItem('iridium663_py_strategies_v1') || '{}'); } catch { return {}; }
  })();
  const open = (id: string) => {
    if (old[id]) { setName(id); setCode(old[id].code); setM({ ...M, ...old[id].m }); return; }
    if (id === 'new') { setName('My strategy'); setCode(BLANK); setM(M); return; }
    const s: any = mine.find((x) => x.id === id);
    if (s) { setName(s.name); setCode(s.versions[0].python.code); setM({ ...M, ...s.versions[0].python.m }); }
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    setName(file.name.replace(/\.py$/, ''));
    setCode(await file.text());
  };

  const exportFile = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([code], { type: 'text/x-python' }));
    a.download = `${name}.py`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const num = (k: string, label: string, unitKey?: string, units?: string[]) => (
    <label className="flex items-center gap-2">
      <span className="flex-1">{label}</span>
      <input type="number" step="any" value={m[k]} onChange={(e) => setM({ ...m, [k]: Number(e.target.value) })} className={`${box} w-24`} />
      {unitKey && (
        <select value={m[unitKey]} onChange={(e) => setM({ ...m, [unitKey]: e.target.value })} className={`${box} w-28`}>
          {units!.map((u) => <option key={u} value={u}>{UNITS[u]}</option>)}
        </select>
      )}
    </label>
  );

  return (
    <div className="p-2 space-y-2 text-[12px]">
      <div className="flex flex-wrap gap-2 items-center">
        <select value="" onChange={(e) => open(e.target.value)} className={box}>
          <option value="">Open…</option>
          <option value="new">New blank strategy</option>
          {mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          {Object.keys(old).map((n) => <option key={n} value={n}>{n} (earlier save)</option>)}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} className={`${box} flex-1`} />
        <label className={`${box} cursor-pointer`}>Import .py
          <input type="file" accept=".py" className="hidden" onChange={(e) => importFile(e.target.files?.[0])} />
        </label>
        <button onClick={exportFile} className={box}>Export .py</button>
        <button onClick={() => savePythonStrategy(name.trim() || 'My strategy', code, m)} className="bg-[#FF9F1C] text-black font-bold px-6 py-1">Save strategy</button>
      </div>
      <div className="grid lg:grid-cols-[1fr_380px] gap-2">
        <textarea value={code} spellCheck={false} onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '    '); } }}
          className={`${box} min-h-[520px] font-mono text-[13px]`} />
        <div className="border border-[var(--t-border)] p-2 space-y-1">
          <label className="flex justify-between">Sizing
            <select value={m.sizing} onChange={(e) => setM({ ...m, sizing: e.target.value })} className={box}><option value="fixed">Fixed quantity</option><option value="risk">From risk</option></select>
          </label>
          {m.sizing === 'fixed' ? num('qty', 'Quantity') : <>{num('risk', 'Risk per trade', 'riskUnit', ['pct', 'usd'])}{num('maxQty', 'Max quantity')}</>}
          {num('stop', 'Stop', 'stopUnit', ['code', 'points', 'usd', 'pct'])}
          {num('target', 'Target', 'targetUnit', ['r', 'points', 'usd', 'pct', 'code'])}
          {num('be', 'Breakeven at', 'beUnit', ['r', 'points', 'usd', 'pct'])}
          {num('trail', 'Trail distance', 'trailUnit', ['points', 'r', 'usd', 'pct'])}
          {num('trailStart', 'Trail starts at')}
          {num('maxTrades', 'Max trades / day')}
          {num('dayTarget', 'Daily target', 'dayTargetUnit', ['usd', 'pct'])}
          {num('dayLoss', 'Daily max loss', 'dayLossUnit', ['usd', 'pct'])}
          <div className="opacity-60">0 turns a setting off.</div>
        </div>
      </div>
    </div>
  );
};
