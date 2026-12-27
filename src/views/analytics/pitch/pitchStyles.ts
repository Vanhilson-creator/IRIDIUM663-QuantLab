/**
 * Scoped palette tokens for the Investor Pitch Tear Sheet.
 * Supports boardroom light ("paper" — archival cream + deep lapis ink)
 * and terminal dark ("dark" — obsidian + amber accent).
 */
export type PitchTheme = 'paper' | 'dark';

export interface PitchPalette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  rule: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  accentText: string;
  gain: string;
  loss: string;
  grid: string;
}

export const PITCH_PALETTES: Record<PitchTheme, PitchPalette> = {
  paper: {
    bg: '#FBF9F5',
    surface: '#F4EFE7',
    surfaceAlt: '#ECE6DB',
    border: '#CFC7B8',
    rule: '#E4DDD0',
    text: '#1C1917',
    muted: '#57534E',
    dim: '#78716C',
    accent: '#1B365D',
    accentText: '#FFFFFF',
    gain: '#0B6E35',
    loss: '#A61D24',
    grid: '#DED7C9',
  },
  dark: {
    bg: '#080A0D',
    surface: '#0E1217',
    surfaceAlt: '#151B22',
    border: '#2B323B',
    rule: '#1C2229',
    text: '#F2F4F7',
    muted: '#A3AEBC',
    dim: '#7B8797',
    accent: '#FFA028',
    accentText: '#000000',
    gain: '#00D26A',
    loss: '#FF4D4D',
    grid: '#1E252F',
  },
};

export const fmtUsd = (val: number | null, signed = false): string => {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = signed ? (val >= 0 ? '+' : '−') : val < 0 ? '−' : '';
  return `${sign}$${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: Math.abs(val) < 100 ? 2 : 0 })}`;
};

export const fmtPct = (val: number | null, digits = 2, signed = false): string => {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = signed ? (val >= 0 ? '+' : '') : '';
  return `${sign}${val.toFixed(digits)}%`;
};

export const fmtNum = (val: number | null, digits = 2): string =>
  val === null || !Number.isFinite(val) ? '—' : val.toFixed(digits);
