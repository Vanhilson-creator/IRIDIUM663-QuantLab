import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DensityId, FontModeId, ThemeId, THEMES, ThemePalette } from './designTokens';

const STORAGE_THEME_KEY = 'iridium663_theme_v1';
const STORAGE_DENSITY_KEY = 'iridium663_density_v1';
const STORAGE_FONT_KEY = 'iridium663_font_v1';

interface ThemeContextValue {
  theme: ThemeId;
  palette: ThemePalette;
  density: DensityId;
  fontMode: FontModeId;
  setTheme: (theme: ThemeId) => void;
  cycleTheme: () => void;
  setDensity: (density: DensityId) => void;
  toggleDensity: () => void;
  setFontMode: (font: FontModeId) => void;
  toggleFontMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const val = localStorage.getItem(key) as T | null;
    if (val && allowed.includes(val)) return val;
  } catch {
    // ignore storage access issues
  }
  return fallback;
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeId>(() =>
    readStored(STORAGE_THEME_KEY, ['terminal', 'slate', 'paper'] as const, 'terminal')
  );
  const [density, setDensityState] = useState<DensityId>(() =>
    readStored(STORAGE_DENSITY_KEY, ['compact', 'comfortable'] as const, 'compact')
  );
  const [fontMode, setFontModeState] = useState<FontModeId>(() =>
    readStored(STORAGE_FONT_KEY, ['mono', 'sans'] as const, 'mono')
  );

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-density', density);
    root.setAttribute('data-font', fontMode);
    root.classList.toggle('dark', theme !== 'paper');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
      localStorage.setItem(STORAGE_DENSITY_KEY, density);
      localStorage.setItem(STORAGE_FONT_KEY, fontMode);
    } catch {
      // ignore storage errors
    }
  }, [theme, density, fontMode]);

  const setTheme = useCallback((next: ThemeId) => setThemeState(next), []);
  const cycleTheme = useCallback(() => {
    setThemeState((prev) =>
      prev === 'terminal' ? 'slate' : prev === 'slate' ? 'paper' : 'terminal'
    );
  }, []);
  const setDensity = useCallback((next: DensityId) => setDensityState(next), []);
  const toggleDensity = useCallback(() => {
    setDensityState((prev) => (prev === 'compact' ? 'comfortable' : 'compact'));
  }, []);
  const setFontMode = useCallback((next: FontModeId) => setFontModeState(next), []);
  const toggleFontMode = useCallback(() => {
    setFontModeState((prev) => (prev === 'mono' ? 'sans' : 'mono'));
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        palette: THEMES[theme],
        density,
        fontMode,
        setTheme,
        cycleTheme,
        setDensity,
        toggleDensity,
        setFontMode,
        toggleFontMode,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
