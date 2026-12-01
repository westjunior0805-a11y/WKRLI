import { useEffect, useState } from 'react';

export type TypographyPreset = 'A' | 'B';

const STORAGE_KEY = 'equipstock_typo_preset_v1';
const EVENT_NAME = 'equipstock-typo-change';

export const TYPOGRAPHY_PRESETS: Record<
  TypographyPreset,
  {
    code: TypographyPreset;
    label: string;
    shortLabel: string;
    name: string;
    fonts: string;
    description: string;
  }
> = {
  A: {
    code: 'A',
    label: 'Option A',
    shortLabel: 'Typo A',
    name: 'Industriel & Technique',
    fonts: 'Space Grotesk · IBM Plex Sans · JetBrains Mono',
    description: 'Titres géométriques industriels, lecture technique haute densité et zéro barré sur les références.',
  },
  B: {
    code: 'B',
    label: 'Option B',
    shortLabel: 'Typo B',
    name: 'Moderne & Épuré',
    fonts: 'Plus Jakarta Sans · IBM Plex Mono',
    description: 'ERP SaaS contemporain ultra-lisible et harmonieux.',
  },
};

export function getTypographyPreset(): TypographyPreset {
  if (typeof window === 'undefined') return 'A';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'A' || saved === 'B') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'A';
}

export function applyTypographyPreset(preset: TypographyPreset): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-typo', preset);
}

export function setTypographyPreset(preset: TypographyPreset): void {
  applyTypographyPreset(preset);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, preset);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<TypographyPreset>(EVENT_NAME, { detail: preset }));
  }
}

export function useTypographyPreset(): [TypographyPreset, (preset: TypographyPreset) => void] {
  const [preset, setPresetState] = useState<TypographyPreset>(() => {
    const initial = getTypographyPreset();
    applyTypographyPreset(initial);
    return initial;
  });

  useEffect(() => {
    applyTypographyPreset(preset);
  }, [preset]);

  useEffect(() => {
    const handleChange = (e: Event) => {
      const custom = e as CustomEvent<TypographyPreset>;
      if (custom.detail === 'A' || custom.detail === 'B') {
        setPresetState(custom.detail);
      }
    };
    window.addEventListener(EVENT_NAME, handleChange);
    return () => window.removeEventListener(EVENT_NAME, handleChange);
  }, []);

  const updatePreset = (next: TypographyPreset) => {
    setPresetState(next);
    setTypographyPreset(next);
  };

  return [preset, updatePreset];
}
