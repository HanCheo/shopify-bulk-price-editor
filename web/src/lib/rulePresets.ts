import type { FilterSpec, PriceRule, TagRule } from '../types';
import { getFilterCollections } from './priceEngine';

export interface UserPricePreset {
  id: string;
  name: string;
  filter?: Partial<FilterSpec>;
  rule: Partial<PriceRule>;
  tagRule?: TagRule | null;
}

export const MAX_USER_PRESETS = 10;

function presetStorageKey(shop: string): string {
  return `inkbevel_price_presets_v2:${shop || 'demo'}`;
}

export function loadUserPresets(shop: string): UserPricePreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(presetStorageKey(shop));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is UserPricePreset =>
          Boolean(p) &&
          typeof p === 'object' &&
          typeof (p as UserPricePreset).id === 'string' &&
          typeof (p as UserPricePreset).name === 'string' &&
          typeof (p as UserPricePreset).rule === 'object' &&
          (p as UserPricePreset).rule !== null,
      )
      .slice(0, MAX_USER_PRESETS)
      .map((preset) => {
        if (!preset.filter) return preset;
        const normalizedCollections = getFilterCollections(preset.filter);
        return {
          ...preset,
          filter: {
            ...preset.filter,
            ...(normalizedCollections.length > 0
              ? { collections: normalizedCollections }
              : {}),
          },
        };
      });
  } catch {
    return [];
  }
}

export function saveUserPresets(shop: string, presets: UserPricePreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      presetStorageKey(shop),
      JSON.stringify(presets.slice(0, MAX_USER_PRESETS)),
    );
  } catch {
    // ignore storage quota errors
  }
}
