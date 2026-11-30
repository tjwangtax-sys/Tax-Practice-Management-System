import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type DisplayTheme = 'warm-paper' | 'dark';

const THEME_STORAGE_KEY = 'tpms_display_theme';

function normalizeStoredTheme(val: unknown): DisplayTheme {
  if (val === 'dark') return 'dark';
  return 'warm-paper';
}

export function getInitialDisplayTheme(): DisplayTheme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return normalizeStoredTheme(stored);
  } catch {
    return 'warm-paper';
  }
}

export function applyDocumentTheme(theme: DisplayTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme === 'dark' ? 'dark' : 'light';
}

interface ThemeContextValue {
  theme: DisplayTheme;
  setTheme: (next: DisplayTheme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'warm-paper',
  setTheme: () => undefined,
  toggleTheme: () => undefined,
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<DisplayTheme>(() => getInitialDisplayTheme());

  useEffect(() => {
    applyDocumentTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme]);

  const setTheme = useCallback((next: DisplayTheme) => {
    setThemeState(normalizeStoredTheme(next));
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'warm-paper' : 'dark'));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
