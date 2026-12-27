import { UTCTimestamp } from 'lightweight-charts';
import { Bar } from '../../types/quant';
import { getEasternParts } from '../../core/math';

export interface LinePoint {
  time: UTCTimestamp;
  value: number;
}

export interface HistogramPoint {
  time: UTCTimestamp;
  value: number;
  color: string;
}

export function inferPricePrecision(bars: Bar[]): { precision: number; minMove: number } {
  const sample = bars.slice(-20);
  if (sample.length === 0) return { precision: 2, minMove: 0.01 };
  const last = Math.abs(sample[sample.length - 1].close);
  if (last > 0 && last < 10) return { precision: 5, minMove: 0.00001 };
  if (last >= 10 && last < 200) return { precision: 3, minMove: 0.001 };
  return { precision: 2, minMove: 0.01 };
}

export function formatChartPrice(price: number, precision: number): string {
  if (!Number.isFinite(price)) return '—';
  return price.toFixed(precision);
}

export function computeEmaSeries(bars: Bar[], period: number): LinePoint[] {
  if (bars.length === 0 || period <= 0) return [];
  const k = 2 / (period + 1);
  let ema = bars[0].close;
  const out: LinePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    ema = i === 0 ? bars[i].close : bars[i].close * k + ema * (1 - k);
    if (i >= period - 1) {
      out.push({ time: bars[i].timeSec as UTCTimestamp, value: Number(ema.toFixed(6)) });
    }
  }
  return out;
}

export function computeSmaSeries(bars: Bar[], period: number): LinePoint[] {
  if (bars.length < period || period <= 0) return [];
  const out: LinePoint[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      out.push({ time: bars[i].timeSec as UTCTimestamp, value: Number((sum / period).toFixed(6)) });
    }
  }
  return out;
}

export function computeBollingerSeries(
  bars: Bar[],
  period = 20,
  stdMult = 2
): {
  basis: LinePoint[];
  upper: LinePoint[];
  lower: LinePoint[];
} {
  const basis: LinePoint[] = [];
  const upper: LinePoint[] = [];
  const lower: LinePoint[] = [];
  if (bars.length < period) return { basis, upper, lower };
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = bars[j].close - mean;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    const t = bars[i].timeSec as UTCTimestamp;
    basis.push({ time: t, value: Number(mean.toFixed(6)) });
    upper.push({ time: t, value: Number((mean + stdMult * sd).toFixed(6)) });
    lower.push({ time: t, value: Number((mean - stdMult * sd).toFixed(6)) });
  }
  return { basis, upper, lower };
}

export function computeSessionVwap(bars: Bar[]): LinePoint[] {
  const out: LinePoint[] = [];
  let currentDate = '';
  let pvSum = 0;
  let volSum = 0;
  for (const b of bars) {
    const et = getEasternParts(b.timestampUtc);
    if (et.dateKey !== currentDate) {
      currentDate = et.dateKey;
      pvSum = 0;
      volSum = 0;
    }
    const tp = (b.high + b.low + b.close) / 3;
    const v = Math.max(1, b.volume);
    pvSum += tp * v;
    volSum += v;
    out.push({ time: b.timeSec as UTCTimestamp, value: Number((pvSum / volSum).toFixed(6)) });
  }
  return out;
}

export function computeOrbSeries(
  bars: Bar[],
  orbMinutes = 15
): {
  high: LinePoint[];
  low: LinePoint[];
  mid: LinePoint[];
} {
  const high: LinePoint[] = [];
  const low: LinePoint[] = [];
  const mid: LinePoint[] = [];
  const orbEndMin = 570 + Math.max(5, Math.min(120, Math.floor(orbMinutes)));
  let curDay = '';
  let oh: number | null = null;
  let ol: number | null = null;
  for (const b of bars) {
    const et = getEasternParts(b.timestampUtc);
    const mins = et.hour * 60 + et.minute;
    if (et.dateKey !== curDay) {
      curDay = et.dateKey;
      oh = null;
      ol = null;
    }
    if (mins >= 570 && mins < orbEndMin) {
      oh = oh === null ? b.high : Math.max(oh, b.high);
      ol = ol === null ? b.low : Math.min(ol, b.low);
    } else if (mins >= orbEndMin && oh !== null && ol !== null) {
      const t = b.timeSec as UTCTimestamp;
      high.push({ time: t, value: oh });
      low.push({ time: t, value: ol });
      mid.push({ time: t, value: Number(((oh + ol) / 2).toFixed(6)) });
    }
  }
  return { high, low, mid };
}

export function computeRsiSeries(bars: Bar[], period = 14): LinePoint[] {
  if (bars.length <= period || period <= 0) return [];
  const out: LinePoint[] = [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = bars[i].close - bars[i - 1].close;
    if (delta >= 0) avgGain += delta;
    else avgLoss -= delta;
  }
  avgGain /= period;
  avgLoss /= period;

  const firstRs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + firstRs);
  out.push({ time: bars[period].timeSec as UTCTimestamp, value: Number(firstRsi.toFixed(2)) });

  for (let i = period + 1; i < bars.length; i++) {
    const delta = bars[i].close - bars[i - 1].close;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: bars[i].timeSec as UTCTimestamp, value: Number(rsi.toFixed(2)) });
  }
  return out;
}

export function computeMacdSeries(
  bars: Bar[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  macd: LinePoint[];
  signal: LinePoint[];
  histogram: HistogramPoint[];
} {
  const macd: LinePoint[] = [];
  const signal: LinePoint[] = [];
  const histogram: HistogramPoint[] = [];
  if (bars.length < slow) return { macd, signal, histogram };

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSig = 2 / (signalPeriod + 1);

  let emaFast = bars[0].close;
  let emaSlow = bars[0].close;
  let sig = 0;
  let sigCount = 0;

  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].close;
    emaFast = i === 0 ? c : c * kFast + emaFast * (1 - kFast);
    emaSlow = i === 0 ? c : c * kSlow + emaSlow * (1 - kSlow);

    if (i >= slow - 1) {
      const m = emaFast - emaSlow;
      const t = bars[i].timeSec as UTCTimestamp;
      macd.push({ time: t, value: Number(m.toFixed(6)) });

      sigCount += 1;
      sig = sigCount === 1 ? m : m * kSig + sig * (1 - kSig);
      if (sigCount >= signalPeriod) {
        const h = m - sig;
        signal.push({ time: t, value: Number(sig.toFixed(6)) });
        histogram.push({
          time: t,
          value: Number(h.toFixed(6)),
          color: h >= 0 ? 'rgba(0, 208, 102, 0.65)' : 'rgba(255, 69, 96, 0.65)',
        });
      }
    }
  }

  return { macd, signal, histogram };
}
