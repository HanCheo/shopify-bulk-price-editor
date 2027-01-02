import { useEffect, useState } from 'react';
import { TRANSLATIONS, translateDynamic, type TranslatedLocale } from './translations';

export type SupportedLocale = 'en' | 'ko' | 'ja' | 'es' | 'fr' | 'de';
export type LocalePreference = 'auto' | SupportedLocale;
export type UiLocale = SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  'en',
  'ko',
  'ja',
  'es',
  'fr',
  'de',
] as const;

export const LOCALE_PREFERENCES: readonly LocalePreference[] = [
  'auto',
  ...SUPPORTED_LOCALES,
] as const;

export const LOCALE_INTL_TAGS: Record<SupportedLocale, string> = {
  en: 'en-US',
  ko: 'ko-KR',
  ja: 'ja-JP',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
};

export const LOCALE_NATIVE_LABELS: Record<SupportedLocale, string> = {
  en: 'English',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
};

export const LOCALE_SHORT_LABELS: Record<SupportedLocale, string> = {
  en: 'EN',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
};

export const LANG_STORAGE_KEY = 'inkbevel_lang';
const LOCALE_CHANGE_EVENT = 'inkbevel:locale-change';

const SUPPORTED_LOCALE_SET = new Set<string>(SUPPORTED_LOCALES);

let memoryPreference: LocalePreference | null = null;

function extractLangBase(raw?: string | null): string | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : null;
}

export function normalizeSupportedLocale(raw?: string | null): SupportedLocale | null {
  const base = extractLangBase(raw);
  if (base && SUPPORTED_LOCALE_SET.has(base)) {
    return base as SupportedLocale;
  }
  return null;
}

export function normalizeLocalePreference(raw?: string | null): LocalePreference | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'auto') return 'auto';
  return normalizeSupportedLocale(trimmed);
}

export function getIntlLocale(lang: SupportedLocale): string {
  return LOCALE_INTL_TAGS[lang] ?? 'en-US';
}

export interface ResolveLocaleOptions {
  queryLocale?: string | null;
  preference?: LocalePreference | null;
  shopifyLocale?: string | null;
  browserLocales?: readonly (string | null | undefined)[];
}

export function resolveLocale(options: ResolveLocaleOptions): SupportedLocale {
  // 1. Explicit URL query ?lang= / ?locale=
  const fromQuery = normalizeSupportedLocale(options.queryLocale);
  if (fromQuery) return fromQuery;

  // 2. Persisted localePreference when not 'auto'
  if (options.preference && options.preference !== 'auto') {
    const fromPref = normalizeSupportedLocale(options.preference);
    if (fromPref) return fromPref;
  }

  // 3. Shopify Admin / browser languages
  const fromShopify = normalizeSupportedLocale(options.shopifyLocale);
  if (fromShopify) return fromShopify;

  if (options.browserLocales) {
    for (const candidate of options.browserLocales) {
      const fromBrowser = normalizeSupportedLocale(candidate);
      if (fromBrowser) return fromBrowser;
    }
  }

  // 4. Fallback
  return 'en';
}

function readStoredPreference(): LocalePreference {
  if (typeof window === 'undefined') return memoryPreference ?? 'auto';
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    const parsed = normalizeLocalePreference(raw);
    if (parsed) {
      memoryPreference = parsed;
      return parsed;
    }
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
  return memoryPreference ?? 'auto';
}

function readBrowserLocaleInputs(): {
  queryLocale: string | null;
  shopifyLocale: string | null;
  browserLocales: string[];
} {
  if (typeof window === 'undefined') {
    return { queryLocale: null, shopifyLocale: null, browserLocales: [] };
  }
  const params = new URLSearchParams(window.location.search);
  const isEmbeddedContext =
    params.get('embedded') === '1' || typeof window.shopify?.idToken === 'function';
  // In embedded Shopify Admin iframes, ?locale= is injected by Shopify as the admin locale,
  // whereas ?lang= (or standalone ?locale=) is an explicit URL override.
  const queryLocale = params.get('lang') || (!isEmbeddedContext ? params.get('locale') : null);
  const shopifyLocale =
    window.shopify?.config?.locale || (isEmbeddedContext ? params.get('locale') : null);
  const browserLocales = [
    ...(navigator.languages ?? []),
    navigator.language,
  ].filter((v): v is string => Boolean(v));

  return { queryLocale, shopifyLocale, browserLocales };
}

export function getLocalePreference(): LocalePreference {
  return readStoredPreference();
}

export function hasUrlLocaleOverride(): boolean {
  if (typeof window === 'undefined') return false;
  const { queryLocale } = readBrowserLocaleInputs();
  return normalizeSupportedLocale(queryLocale) !== null;
}

export function detectAutoLocale(): SupportedLocale {
  const { shopifyLocale, browserLocales } = readBrowserLocaleInputs();
  return resolveLocale({ shopifyLocale, browserLocales });
}

export function detectUiLocale(): SupportedLocale {
  if (typeof window === 'undefined') return 'en';
  const { queryLocale, shopifyLocale, browserLocales } = readBrowserLocaleInputs();
  return resolveLocale({
    queryLocale,
    preference: readStoredPreference(),
    shopifyLocale,
    browserLocales,
  });
}

function writePreferenceStorage(next: LocalePreference): void {
  memoryPreference = next;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
}

function syncDocumentAndNotify(): void {
  if (typeof window === 'undefined') return;
  document.documentElement.lang = detectUiLocale();
  window.dispatchEvent(new Event(LOCALE_CHANGE_EVENT));
}

export function setLocalePreference(next: LocalePreference): void {
  if (typeof window === 'undefined') {
    memoryPreference = next;
    return;
  }
  const normalized = normalizeLocalePreference(next) ?? 'auto';
  writePreferenceStorage(normalized);

  try {
    const url = new URL(window.location.href);
    const isEmbeddedContext =
      url.searchParams.get('embedded') === '1' || typeof window.shopify?.idToken === 'function';
    if (normalized === 'auto') {
      url.searchParams.delete('lang');
      if (!isEmbeddedContext) url.searchParams.delete('locale');
    } else if (!isEmbeddedContext || url.searchParams.has('lang')) {
      url.searchParams.set('lang', normalized);
      if (!isEmbeddedContext) url.searchParams.delete('locale');
    }
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history errors in opaque origins.
  }

  syncDocumentAndNotify();
}

export function reconcileRemoteLocalePreference(remote: LocalePreference): void {
  const normalized = normalizeLocalePreference(remote) ?? 'auto';
  writePreferenceStorage(normalized);
  syncDocumentAndNotify();
}

export function setUiLocale(next: UiLocale): void {
  setLocalePreference(next);
}

export function translate(lang: SupportedLocale, en: string, ko: string): string {
  if (lang === 'en') return en;
  if (lang === 'ko') return ko;
  const dict = TRANSLATIONS[lang as TranslatedLocale];
  const exact = dict[en];
  if (exact) return exact;
  const dynamic = translateDynamic(lang as TranslatedLocale, en);
  if (dynamic !== null) return dynamic;
  return en;
}

export function formatDateTime(iso: string, lang: SupportedLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(getIntlLocale(lang));
}

export function formatTime(iso: string, lang: SupportedLocale): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(getIntlLocale(lang));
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
  const [lang, setLang] = useState<SupportedLocale>(detectUiLocale);
  const [preference, setPrefState] = useState<LocalePreference>(getLocalePreference);

  useEffect(() => {
    const sync = () => {
      const nextLang = detectUiLocale();
      const nextPref = getLocalePreference();
      setLang(nextLang);
      setPrefState(nextPref);
      document.documentElement.lang = nextLang;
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

  const t = (en: string, ko: string): string => translate(lang, en, ko);

  return {
    lang,
    preference,
    intlLocale: getIntlLocale(lang),
    setLocale: setUiLocale,
    setPreference: setLocalePreference,
    t,
  };
}
