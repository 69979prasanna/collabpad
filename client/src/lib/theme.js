// client/src/lib/theme.js
// Theme preference: 'light' | 'dark' | 'system'. The resolved theme is written to
// <html data-theme>. index.html runs the same logic inline before first paint so
// the page never flashes the wrong theme; this hook takes over after mount.
import { useCallback, useEffect, useState } from 'react';

export const THEME_KEY = 'collabpad_theme';
const PREFS = ['light', 'dark', 'system'];

function readPreference() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (PREFS.includes(saved)) return saved;
  } catch {
    // storage unavailable: fall back to the system setting
  }
  return 'system';
}

function systemTheme() {
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function useTheme() {
  const [preference, setPreferenceState] = useState(readPreference);
  const [system, setSystem] = useState(systemTheme);

  // Follow the OS setting while the preference is 'system'
  useEffect(() => {
    let mq;
    try {
      mq = window.matchMedia('(prefers-color-scheme: light)');
    } catch {
      return undefined;
    }
    const onChange = () => setSystem(mq.matches ? 'light' : 'dark');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved = preference === 'system' ? system : preference;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;
  }, [resolved]);

  const setPreference = useCallback((next) => {
    if (!PREFS.includes(next)) return;
    setPreferenceState(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // not persisted; still applied for this session
    }
  }, []);

  return { preference, resolved, setPreference };
}
