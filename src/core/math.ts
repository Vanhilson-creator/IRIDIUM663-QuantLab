/**
 * Deterministic math, PRNG, SHA-256 fingerprinting, tick-aware integer arithmetic,
 * and statistical research utilities.
 */

export const ENGINE_VERSION = 'IRIDIUM663-ENGINE-1.1.0';

/**
 * Seeded 32-bit PRNG (Mulberry32) for deterministic synthetic data,
 * random parameter search, and Monte Carlo resampling.
 */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller standard normal sample from a seeded RNG.
 */
export function normalSample(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

/**
 * Round a floating price strictly to the nearest exchange tick using scaled integers.
 */
export function roundToTick(price: number, tickSize: number): number {
  if (tickSize <= 0 || !Number.isFinite(tickSize)) return price;
  const ticks = Math.round(price / tickSize);
  const decimals = Math.max(0, (tickSize.toString().split('.')[1] || '').length);
  return Number((ticks * tickSize).toFixed(decimals));
}

/**
 * Convert price difference into integer ticks (eliminating IEEE-754 drift).
 */
export function priceDiffToTicks(exitPrice: number, entryPrice: number, tickSize: number): number {
  if (tickSize <= 0) return 0;
  return Math.round((exitPrice - entryPrice) / tickSize);
}

/**
 * Compute linear futures gross P&L in exact integer cents using tick math.
 */
export function futuresGrossPnlCents(
  entryPrice: number,
  exitPrice: number,
  qty: number,
  side: 'long' | 'short',
  tickSize: number,
  multiplier: number
): number {
  const ticks = priceDiffToTicks(exitPrice, entryPrice, tickSize);
  const signedTicks = side === 'long' ? ticks : -ticks;
  const tickValueCents = Math.round(tickSize * multiplier * 100);
  return signedTicks * tickValueCents * qty;
}

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/**
 * Compute SHA-256 hex digest using Web Crypto when available, falling back to
 * a deterministic 64-hex-character dual-round hash so fingerprinting works synchronously too.
 */
export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(input);
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return fastHashHex(input);
}

export function fastHashHex(input: string): string {
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5];
  const parts = seeds.map((seed, idx) => {
    let h = seed >>> 0;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i) + idx * 17;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  });
  return parts.join('');
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function stdDev(values: number[], sample = true): number {
  if (values.length < (sample ? 2 : 1)) return 0;
  const m = mean(values);
  const sumSq = values.reduce((acc, v) => acc + (v - m) * (v - m), 0);
  return Math.sqrt(sumSq / (values.length - (sample ? 1 : 0)));
}

export function skewness(values: number[]): number {
  if (values.length < 3) return 0;
  const m = mean(values);
  const s = stdDev(values, false);
  if (s === 0) return 0;
  const sum = values.reduce((acc, v) => acc + Math.pow((v - m) / s, 3), 0);
  return sum / values.length;
}

export function excessKurtosis(values: number[]): number {
  if (values.length < 4) return 0;
  const m = mean(values);
  const s = stdDev(values, false);
  if (s === 0) return 0;
  const sum = values.reduce((acc, v) => acc + Math.pow((v - m) / s, 4), 0);
  return sum / values.length - 3;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (Math.max(0, Math.min(100, p)) / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function pearsonCorrelation(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += x[i];
    sy += y[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] - mx;
    const b = y[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  if (denom === 0) return null;
  return num / denom;
}

export interface RegressionResult {
  n: number;
  slope: number;
  intercept: number;
  rSquared: number;
  correlation: number;
  stdErrorSlope: number;
  tStat: number;
  ci95Low: number;
  ci95High: number;
}

export function olsRegression(x: number[], y: number[]): RegressionResult | null {
  const n = Math.min(x.length, y.length);
  if (n < 5) return null;
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * x[i];
    rss += (y[i] - pred) * (y[i] - pred);
  }
  const rSquared = Math.max(0, Math.min(1, 1 - rss / syy));
  const mse = rss / (n - 2);
  const stdErrorSlope = Math.sqrt(mse / sxx);
  const tStat = stdErrorSlope === 0 ? 0 : slope / stdErrorSlope;
  const tCrit = 1.96;
  return {
    n,
    slope,
    intercept,
    rSquared,
    correlation: sxy / Math.sqrt(sxx * syy),
    stdErrorSlope,
    tStat,
    ci95Low: slope - tCrit * stdErrorSlope,
    ci95High: slope + tCrit * stdErrorSlope,
  };
}

export function formatCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (value < -0.004) return `-$${formatted}`;
  if (showSign && value > 0.004) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatPct(value: number | null, digits = 2, showSign = false): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(digits)}%`;
}

export function formatNumber(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function shortHash(hash: string): string {
  if (!hash) return '—';
  return hash.slice(0, 10);
}

export function formatUtcShort(iso: string): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 16) + 'Z';
}

export function getEasternParts(isoUtc: string): { hour: number; minute: number; weekday: string; dateKey: string } {
  try {
    const d = new Date(isoUtc);
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour12: false,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const parts = fmt.formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const rawHour = Number(get('hour'));
    return {
      hour: rawHour === 24 ? 0 : rawHour,
      minute: Number(get('minute')),
      weekday: get('weekday'),
      dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    };
  } catch {
    const d = new Date(isoUtc);
    return {
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()],
      dateKey: isoUtc.slice(0, 10),
    };
  }
}

export function isRthEastern(isoUtc: string, startHHMM = '09:30', endHHMM = '16:00'): boolean {
  const { hour, minute, weekday } = getEasternParts(isoUtc);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  const mins = hour * 60 + minute;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  return mins >= sh * 60 + sm && mins < eh * 60 + em;
}

export function timeframeToMs(tf: string): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '30m':
      return 30 * 60_000;
    case '45m':
      return 45 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1d':
      return 24 * 60 * 60_000;
    default:
      return 15 * 60_000;
  }
}

export function annualisationBarsPerYear(tf: string): { factor: number; note: string } {
  switch (tf) {
    case '1m':
      return { factor: 252 * 390, note: '252 trading days × 390 1m RTH bars' };
    case '5m':
      return { factor: 252 * 78, note: '252 trading days × 78 5m RTH bars' };
    case '15m':
      return { factor: 252 * 26, note: '252 trading days × 26 15m RTH bars' };
    case '30m':
      return { factor: 252 * 48, note: '252 trading days × 48 30m bars (24h CFD)' };
    case '45m':
      return { factor: 252 * 32, note: '252 trading days × 32 45m UTC-anchored bars' };
    case '1h':
      return { factor: 252 * 6.5, note: '252 trading days × 6.5 1h RTH bars' };
    case '4h':
      return { factor: 252 * 6, note: '252 trading days × 6 4h bars' };
    case '1d':
    default:
      return { factor: 252, note: '252 trading days / year' };
  }
}

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const ts = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${ts}${rand}`;
}
