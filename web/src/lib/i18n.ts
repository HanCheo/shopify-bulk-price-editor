import { useEffect, useState } from 'react';

export type UiLocale = 'en' | 'ko';

export const LANG_STORAGE_KEY = 'inkbevel_lang';
const LOCALE_CHANGE_EVENT = 'inkbevel:locale-change';

function extractLangBase(raw?: string | null): string | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : null;
}

function normalizeSupportedLocale(raw?: string | null): UiLocale | null {
  const base = extractLangBase(raw);
  if (base === 'ko') return 'ko';
  if (base === 'en') return 'en';
  return null;
}

// Explicit choices (Shopify locale, ?lang=, localStorage) must not fall through to browser locale.
function normalizeExplicitLocale(raw?: string | null): UiLocale | null {
  const base = extractLangBase(raw);
  if (!base) return null;
  return base === 'ko' ? 'ko' : 'en';
}

export function detectUiLocale(): UiLocale {
  if (typeof window === 'undefined') return 'en';

  // 1. Shopify Admin App Bridge runtime config locale
  const shopifyConfigLocale = normalizeExplicitLocale(window.shopify?.config?.locale);
  if (shopifyConfigLocale) return shopifyConfigLocale;

  // 2. URL query param (?lang= primary, ?locale= alias)
  const params = new URLSearchParams(window.location.search);
  const queryLocale = normalizeExplicitLocale(params.get('lang') || params.get('locale'));
  if (queryLocale) return queryLocale;

  // 3. Shared homepage/sandbox localStorage key
  try {
    const savedLocale = normalizeExplicitLocale(window.localStorage.getItem(LANG_STORAGE_KEY));
    if (savedLocale) return savedLocale;
  } catch {
    // Ignore storage access errors in restricted iframes.
  }

  // 4. Browser language preference
  const browserCandidates = [
    ...(navigator.languages ?? []),
    navigator.language,
  ];
  for (const candidate of browserCandidates) {
    const normalized = normalizeSupportedLocale(candidate);
    if (normalized) return normalized;
  }

  return 'en';
}

export function setUiLocale(next: UiLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', next);
    url.searchParams.delete('locale');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history errors in opaque origins.
  }
  document.documentElement.lang = next;
  window.dispatchEvent(new Event(LOCALE_CHANGE_EVENT));
}

export function formatDateTime(iso: string, lang: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US');
}

export function formatTime(iso: string, lang: UiLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(lang === 'ko' ? 'ko-KR' : 'en-US');
}

export function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function toDatetimeLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseLocalDatetime(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(/\s+/, 'T');
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function useLocale() {
  const [lang, setLang] = useState<UiLocale>(detectUiLocale);

  useEffect(() => {
    const sync = () => {
      const next = detectUiLocale();
      setLang(next);
      document.documentElement.lang = next;
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === LANG_STORAGE_KEY) sync();
    };
    window.addEventListener('languagechange', sync);
    window.addEventListener('popstate', sync);
    window.addEventListener('storage', onStorage);
    window.addEventListener(LOCALE_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('languagechange', sync);
      window.removeEventListener('popstate', sync);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(LOCALE_CHANGE_EVENT, sync);
    };
  }, []);

  const t = (en: string, ko: string): string => (lang === 'ko' ? ko : en);

  return {
    lang,
    intlLocale: lang === 'ko' ? 'ko-KR' : 'en-US',
    setLocale: setUiLocale,
    t,
  };
}
