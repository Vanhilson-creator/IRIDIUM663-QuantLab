import { runBacktest } from '../core/backtestEngine';

const BOOT = `
class Obj:
    def __init__(s, **k): s.__dict__.update(k)
class Ctx:
    def __init__(s): s.prev=None; s.bar=None; s.position=None; s._o=None; s._h=None; s._day=None
    def buy(s, stop=None, target=None): s._o=('buy',stop,target)
    def sell(s, stop=None, target=None): s._o=('sell',stop,target)
    def close(s): s._o=('flat',None,None)
    def ema(s,n): return s._h.ema(n)
    def sma(s,n): return s._h.sma(n)
    def atr(s,n): return s._h.atr(n)
    def rsi(s,n): return s._h.rsi(n)
    def highest(s,n): return s._h.highestHigh(n, True)
    def lowest(s,n): return s._h.lowestLow(n, True)
    def vwap(s): return s._h.vwapSession()
def _make(cls):
    st, c = cls(), Ctx()
    if hasattr(st,'on_start'): st.on_start(c)
    def step(o,h,l,cl,v,t,day,qty,entry,helpers):
        c.prev=c.bar; c.bar=Obj(open=o,high=h,low=l,close=cl,volume=v,time=t)
        c.position=Obj(qty=qty,entry_price=entry) if qty else None
        c._h=helpers; c._o=None
        if day!=c._day:
            c._day=day
            if hasattr(st,'on_new_day'): st.on_new_day(c)
        st.on_bar(c)
        return c._o
    return step
`;

self.onmessage = async ({ data }) => {
  const { code, m, opts } = data;
  const logs: string[] = [];
  try {
    const url = '/pyodide/pyodide.mjs';
    const { loadPyodide } = await import(/* @vite-ignore */ url);
    const py = await loadPyodide({ stdout: (s: string) => logs.length < 500 && logs.push(s) });
    py.runPython(BOOT);
    py.runPython(code);
    const step = py.runPython('_make(Strategy)');
    const { instrument, config } = opts;
    const pv = instrument.pointValue ?? instrument.multiplier ?? instrument.contractSize ?? 1;
    const cap = config.initialCapital;
    const usd = (v: number, unit: string) => (unit === 'pct' ? (cap * v) / 100 : v);
    let day = '';
    let dayStart = cap;
    let skipped = 0;
    const plan: { t: string; sl?: number; tp?: number; tpPrice?: number }[] = [];

    const fn = (ctx: any) => {
      const b = ctx.bar;
      const d = b.timestampUtc.slice(0, 10);
      if (d !== day) { day = d; dayStart = ctx.equity; }
      const out = step(b.open, b.high, b.low, b.close, b.volume, b.timestampUtc, d, ctx.positionQty, ctx.avgEntryPrice, ctx.helpers);
      const target$ = usd(m.dayTarget, m.dayTargetUnit);
      const done = target$ > 0 && ctx.equity - dayStart >= target$;
      if (done && ctx.positionQty) return { action: 'flat', reason: 'daily target' };
      if (!out) return null;
      const [action, stop, target] = out.toJs ? out.toJs() : out;
      if (action === 'flat') return { action };
      if (done || ctx.positionQty) return null;

      // Stop distance in price units. USD and % stops need a quantity, so they use the fixed one.
      let qty = m.qty;
      let dist = stop != null ? Math.abs(b.close - stop) : 0;
      if (m.stopUnit === 'points') dist = m.stop;
      if (m.stopUnit === 'usd' || m.stopUnit === 'pct') dist = usd(m.stop, m.stopUnit) / (qty * pv);
      if (m.sizing === 'risk') {
        const step_ = instrument.assetClass === 'cfd' ? 0.01 : 1;
        qty = dist > 0 ? Math.floor(usd(m.risk, m.riskUnit) / (dist * pv) / step_) * step_ : 0;
        qty = Math.min(Number(qty.toFixed(2)), m.maxQty);
        if (qty <= 0) { skipped++; return null; }
      }
      const points = (v: number, unit: string) =>
        !v ? undefined : unit === 'points' ? v : unit === 'r' ? (dist ? v * dist : undefined) : usd(v, unit) / (qty * pv);
      plan.push({ t: b.timestampUtc, sl: dist || undefined, tp: m.targetUnit === 'code' ? undefined : points(m.target, m.targetUnit), tpPrice: m.targetUnit === 'code' ? target ?? undefined : undefined });
      return {
        action,
        quantity: qty,
        stopLossPoints: dist || undefined,
        takeProfitPoints: m.targetUnit === 'code' ? undefined : points(m.target, m.targetUnit),
        takeProfitPrice: m.targetUnit === 'code' ? target ?? undefined : undefined,
        breakevenTriggerPoints: points(m.be, m.beUnit),
        trailingStopPoints: points(m.trail, m.trailUnit),
        trailingActivatePoints: points(m.trailStart, m.trailUnit),
      };
    };
    let failure = '';
    // The engine swallows per-bar errors, so keep the first one and report it.
    const guarded = (ctx: any) => {
      if (failure) return null;
      try { return fn(ctx); } catch (e) { failure = String((e as Error).message || e); return null; }
    };
    const res: any = runBacktest({ ...opts, compiledFnOverride: guarded });
    if (failure) throw new Error(failure);
    if (res.summary.status === 'failed') throw new Error(res.summary.errorMessage);
    if (skipped) logs.push(`${skipped} signals skipped: risk too small for the minimum size, or no stop.`);
    res.summary.py = { logs, plan, code, m }; // kept with the run for review
    self.postMessage({ res, logs });
  } catch (e) {
    self.postMessage({ error: String((e as Error).message || e), logs });
  }
};
