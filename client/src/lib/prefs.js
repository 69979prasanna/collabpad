// client/src/lib/prefs.js
// Small helpers for UI preferences kept in localStorage (layout, editor options).
import { useCallback, useState } from 'react';

export function readPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : fallback;
  } catch {
    return fallback;
  }
}

// Object-valued state persisted under `key`. Unknown or broken stored values
// fall back to `fallback`; fields missing from storage take their defaults.
export function usePersistentPrefs(key, fallback) {
  const [value, setValue] = useState(() => readPref(key, fallback));
  const update = useCallback(
    (patch) => {
      setValue((prev) => {
        const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // not persisted; still applied for this session
        }
        return next;
      });
    },
    [key]
  );
  return [value, update];
}

// Initials for an avatar: "Engineer-1002" -> "E2", "Ada Lovelace" -> "AL".
export function initials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1];
  const second = /^\d+$/.test(last) ? last[last.length - 1] : last[0];
  return (parts[0][0] + second).toUpperCase();
}
