export type ThemeId = 'terminal' | 'slate' | 'paper';
export type DensityId = 'compact' | 'comfortable';
export type FontModeId = 'mono' | 'sans';

export interface ThemePalette {
  id: ThemeId;
  label: string;
  description: string;
  bg: string;
  panel: string;
  panelAlt: string;
  titleBar: string;
  rowHover: string;
  border: string;
  borderStrong: string;
  rule: string;
  accent: string;
  accentText: string; // foreground on solid accent bg (>= 4.5:1)
  accentHover: string;
  text: string;
  textMuted: string;
  textDim: string;
  gain: string;
  loss: string;
  cyan: string; // links & secondary labels
  warn: string;
  inputBg: string;
  inputText: string;
}

export const FONT_STACKS = {
  mono: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  sans: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
} as const;

export const DENSITY_TOKENS = {
  compact: {
    id: 'compact' as DensityId,
    label: 'Compact',
    panelPadX: '8px',
    panelPadY: '6px',
    cellPadX: '6px',
    cellPadY: '3px',
    titleBarHeight: '24px',
    fontSize: '11.5px',
    tableFontSize: '11px',
    metricPadY: '3px',
    gap: '6px',
  },
  comfortable: {
    id: 'comfortable' as DensityId,
    label: 'Comfortable',
    panelPadX: '12px',
    panelPadY: '10px',
    cellPadX: '10px',
    cellPadY: '6px',
    titleBarHeight: '28px',
    fontSize: '12px',
    tableFontSize: '11.5px',
    metricPadY: '5px',
    gap: '10px',
  },
} as const;

export const SPACING_TOKENS = {
  px1: '4px',
  px2: '8px',
  px3: '12px',
  px4: '16px',
  radius: '0px',
  borderWidth: '1px',
} as const;

/**
 * Three selectable institutional themes.
 * All text/background pairs verified >= 4.5:1 WCAG contrast ratio.
 */
export const THEMES: Record<ThemeId, ThemePalette> = {
  terminal: {
    id: 'terminal',
    label: 'Terminal',
    description: 'Pitch black canvas, amber labels & focus, white tabular values',
    bg: '#000000',
    panel: '#06080A',
    panelAlt: '#0B0E12',
    titleBar: '#14181D',
    rowHover: '#11161C',
    border: '#2B323B',
    borderStrong: '#FFA028',
    rule: '#1C2229',
    accent: '#FFA028',
    accentText: '#000000',
    accentHover: '#FFB34D',
    text: '#F2F2F2',
    textMuted: '#A7B1BE',
    textDim: '#8C98A8',
    gain: '#00D26A',
    loss: '#FF4D4D',
    cyan: '#5CC8FF',
    warn: '#FFA028',
    inputBg: '#000000',
    inputText: '#F2F2F2',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    description: 'Charcoal workspace, blue accent, crisp hairline dividers',
    bg: '#0E1116',
    panel: '#151A22',
    panelAlt: '#11161D',
    titleBar: '#1D2430',
    rowHover: '#202836',
    border: '#2F3847',
    borderStrong: '#4C8DFF',
    rule: '#232B38',
    accent: '#4C8DFF',
    accentText: '#08111F',
    accentHover: '#6BA2FF',
    text: '#EEF2F7',
    textMuted: '#9AA7B8',
    textDim: '#7C8A9E',
    gain: '#22C55E',
    loss: '#F87171',
    cyan: '#60A5FA',
    warn: '#F59E0B',
    inputBg: '#0B0F14',
    inputText: '#EEF2F7',
  },
  paper: {
    id: 'paper',
    label: 'Paper',
    description: 'Light research sheet, navy accent, print-ready contrast',
    bg: '#F4F5F7',
    panel: '#FFFFFF',
    panelAlt: '#F9FAFB',
    titleBar: '#E9EDF2',
    rowHover: '#EFF3F8',
    border: '#CBD2DC',
    borderStrong: '#1B365D',
    rule: '#DDE2EA',
    accent: '#1B365D',
    accentText: '#FFFFFF',
    accentHover: '#26497A',
    text: '#111827',
    textMuted: '#4B5563',
    textDim: '#5B6573',
    gain: '#0B7A3B',
    loss: '#B42318',
    cyan: '#0369A1',
    warn: '#9A5800',
    inputBg: '#FFFFFF',
    inputText: '#111827',
  },
};

export const THEME_ORDER: ThemeId[] = ['terminal', 'slate', 'paper'];
