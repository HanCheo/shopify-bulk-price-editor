import { useCallback, useEffect, useState } from 'react';
import type { DynamicFormatter, LocaleBundle } from './locales/types';

export type SupportedLocale =
  | 'en'
  | 'ko'
  | 'ja'
  | 'es'
  | 'fr'
  | 'de'
  | 'zh-CN'
  | 'zh-TW'
  | 'pt-BR'
  | 'pt-PT'
  | 'it'
  | 'nl'
  | 'sv'
  | 'da'
  | 'fi'
  | 'nb'
  | 'pl'
  | 'cs'
  | 'th'
  | 'tr'
  | 'vi'
  | 'id';

export type TranslatedLocale = Exclude<SupportedLocale, 'en' | 'ko'>;
export type LocalePreference = 'auto' | SupportedLocale;
export type UiLocale = SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  'en',
  'ko',
  'ja',
  'es',
  'fr',
  'de',
  'zh-CN',
  'zh-TW',
  'pt-BR',
  'pt-PT',
  'it',
  'nl',
  'sv',
  'da',
  'fi',
  'nb',
  'pl',
  'cs',
  'th',
  'tr',
  'vi',
  'id',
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
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  'pt-BR': 'pt-BR',
  'pt-PT': 'pt-PT',
  it: 'it-IT',
  nl: 'nl-NL',
  sv: 'sv-SE',
  da: 'da-DK',
  fi: 'fi-FI',
  nb: 'nb-NO',
  pl: 'pl-PL',
  cs: 'cs-CZ',
  th: 'th-TH',
  tr: 'tr-TR',
  vi: 'vi-VN',
  id: 'id-ID',
};

export const LOCALE_NATIVE_LABELS: Record<SupportedLocale, string> = {
  en: 'English',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  'pt-BR': 'Português (Brasil)',
  'pt-PT': 'Português (Portugal)',
  it: 'Italiano',
  nl: 'Nederlands',
  sv: 'Svenska',
  da: 'Dansk',
  fi: 'Suomi',
  nb: 'Norsk (Bokmål)',
  pl: 'Polski',
  cs: 'Čeština',
  th: 'ไทย',
  tr: 'Türkçe',
  vi: 'Tiếng Việt',
  id: 'Bahasa Indonesia',
};

export const LOCALE_SHORT_LABELS: Record<SupportedLocale, string> = {
  en: 'EN',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  'pt-BR': 'Português (BR)',
  'pt-PT': 'Português (PT)',
  it: 'Italiano',
  nl: 'Nederlands',
  sv: 'Svenska',
  da: 'Dansk',
  fi: 'Suomi',
  nb: 'Norsk',
  pl: 'Polski',
  cs: 'Čeština',
  th: 'ไทย',
  tr: 'Türkçe',
  vi: 'Tiếng Việt',
  id: 'Indonesia',
};

export const WEEKDAY_LABELS: Record<SupportedLocale, readonly string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ko: ['일', '월', '화', '수', '목', '금', '토'],
  ja: ['日', '月', '火', '水', '木', '金', '土'],
  es: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
  fr: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
  de: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  'zh-CN': ['日', '一', '二', '三', '四', '五', '六'],
  'zh-TW': ['日', '一', '二', '三', '四', '五', '六'],
  'pt-BR': ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'],
  'pt-PT': ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'],
  it: ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'],
  nl: ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za'],
  sv: ['Sön', 'Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör'],
  da: ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'],
  fi: ['Su', 'Ma', 'Ti', 'Ke', 'To', 'Pe', 'La'],
  nb: ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'],
  pl: ['Ndz', 'Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob'],
  cs: ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'],
  th: ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'],
  tr: ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
  vi: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
  id: ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'],
};

export const LANG_STORAGE_KEY = 'inkbevel_lang';
const LOCALE_CHANGE_EVENT = 'inkbevel:locale-change';
const LOCALE_BUNDLE_EVENT = 'inkbevel:locale-bundle';

const EXACT_LOCALE_MAP: Record<string, SupportedLocale> = {
  en: 'en',
  ko: 'ko',
  ja: 'ja',
  es: 'es',
  fr: 'fr',
  de: 'de',
  'zh-cn': 'zh-CN',
  'zh-sg': 'zh-CN',
  'zh-hans': 'zh-CN',
  'zh-hans-cn': 'zh-CN',
  'zh-hans-sg': 'zh-CN',
  'zh-tw': 'zh-TW',
  'zh-hk': 'zh-TW',
  'zh-mo': 'zh-TW',
  'zh-hant': 'zh-TW',
  'zh-hant-tw': 'zh-TW',
  'zh-hant-hk': 'zh-TW',
  'pt-br': 'pt-BR',
  'pt-pt': 'pt-PT',
  it: 'it',
  nl: 'nl',
  sv: 'sv',
  da: 'da',
  fi: 'fi',
  nb: 'nb',
  'nb-no': 'nb',
  no: 'nb',
  'no-no': 'nb',
  nn: 'nb',
  'nn-no': 'nb',
  pl: 'pl',
  cs: 'cs',
  th: 'th',
  tr: 'tr',
  vi: 'vi',
  id: 'id',
};

const BASE_LOCALE_FALLBACK: Record<string, SupportedLocale> = {
  en: 'en',
  ko: 'ko',
  ja: 'ja',
  es: 'es',
  fr: 'fr',
  de: 'de',
  zh: 'zh-CN',
  pt: 'pt-BR',
  it: 'it',
  nl: 'nl',
  sv: 'sv',
  da: 'da',
  fi: 'fi',
  nb: 'nb',
  no: 'nb',
  nn: 'nb',
  pl: 'pl',
  cs: 'cs',
  th: 'th',
  tr: 'tr',
  vi: 'vi',
  id: 'id',
};

type DynamicMatcher = (en: string, formatters: readonly DynamicFormatter[]) => string | null;

// Static dynamic-import map so Vite emits one lazy chunk per non-en/ko locale.
const LOCALE_LOADERS: Record<TranslatedLocale, () => Promise<{ default: LocaleBundle }>> = {
  ja: () => import('./locales/ja'),
  es: () => import('./locales/es'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
  'zh-CN': () => import('./locales/zh-CN'),
  'zh-TW': () => import('./locales/zh-TW'),
  'pt-BR': () => import('./locales/pt-BR'),
  'pt-PT': () => import('./locales/pt-PT'),
  it: () => import('./locales/it'),
  nl: () => import('./locales/nl'),
  sv: () => import('./locales/sv'),
  da: () => import('./locales/da'),
  fi: () => import('./locales/fi'),
  nb: () => import('./locales/nb'),
  pl: () => import('./locales/pl'),
  cs: () => import('./locales/cs'),
  th: () => import('./locales/th'),
  tr: () => import('./locales/tr'),
  vi: () => import('./locales/vi'),
  id: () => import('./locales/id'),
};

const loadedBundles: Partial<Record<TranslatedLocale, LocaleBundle>> = {};
const inflightLoads: Partial<Record<TranslatedLocale, Promise<void>>> = {};
let dynamicMatcher: DynamicMatcher | null = null;
let bundleVersion = 0;

let memoryPreference: LocalePreference | null = null;

export function normalizeSupportedLocale(raw?: string | null): SupportedLocale | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return null;

  const exact = EXACT_LOCALE_MAP[cleaned];
  if (exact) return exact;

  const parts = cleaned.split('-').filter(Boolean);
  if (parts.length >= 2) {
    const twoPart = `${parts[0]}-${parts[1]}`;
    if (EXACT_LOCALE_MAP[twoPart]) return EXACT_LOCALE_MAP[twoPart];
    if (parts[0] === 'zh' && parts.some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo')) {
      return 'zh-TW';
    }
    if (parts[0] === 'zh' && parts.some((p) => p === 'hans' || p === 'cn' || p === 'sg')) {
      return 'zh-CN';
    }
  }

  const base = parts[0];
  if (base && /^[a-z]{2,3}$/.test(base) && BASE_LOCALE_FALLBACK[base]) {
    return BASE_LOCALE_FALLBACK[base];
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

export function ensureLocaleLoaded(lang: SupportedLocale): Promise<void> {
  if (lang === 'en' || lang === 'ko') return Promise.resolve();
  if (loadedBundles[lang] && dynamicMatcher) return Promise.resolve();
  const existing = inflightLoads[lang];
  if (existing) return existing;

  const task = Promise.all([
    loadedBundles[lang] ? Promise.resolve({ default: loadedBundles[lang]! }) : LOCALE_LOADERS[lang](),
    dynamicMatcher
      ? Promise.resolve({ matchDynamicPattern: dynamicMatcher })
      : import('./locales/dynamicPatterns'),
  ])
    .then(([bundleMod, dynMod]) => {
      loadedBundles[lang] = bundleMod.default;
      dynamicMatcher = dynMod.matchDynamicPattern;
      bundleVersion += 1;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(LOCALE_BUNDLE_EVENT));
      }
    })
    .catch(() => {
      // Keep English fallback gracefully if a locale chunk fails to load.
    })
    .finally(() => {
      delete inflightLoads[lang];
    });

  inflightLoads[lang] = task;
  return task;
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
  const active = detectUiLocale();
  document.documentElement.lang = active;
  void ensureLocaleLoaded(active);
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
  const bundle = loadedBundles[lang];
  if (!bundle) {
    void ensureLocaleLoaded(lang);
    return en;
  }
  const exact = bundle.messages[en];
  if (exact) return exact;
  if (dynamicMatcher) {
    const dynamic = dynamicMatcher(en, bundle.dynamic);
    if (dynamic !== null) return dynamic;
  }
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

// Start fetching the active locale chunk immediately on module load.
if (typeof window !== 'undefined') {
  void ensureLocaleLoaded(detectUiLocale());
}

export function useLocale() {
  const [lang, setLang] = useState<SupportedLocale>(detectUiLocale);
  const [preference, setPrefState] = useState<LocalePreference>(getLocalePreference);
  const [version, setVersion] = useState<number>(() => bundleVersion);

  useEffect(() => {
    const sync = () => {
      const nextLang = detectUiLocale();
      const nextPref = getLocalePreference();
      setLang(nextLang);
      setPrefState(nextPref);
      setVersion(bundleVersion);
      document.documentElement.lang = nextLang;
      void ensureLocaleLoaded(nextLang);
    };
    const onBundleLoaded = () => {
      setVersion(bundleVersion);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === LANG_STORAGE_KEY) sync();
    };
    window.addEventListener('languagechange', sync);
    window.addEventListener('popstate', sync);
    window.addEventListener('storage', onStorage);
    window.addEventListener(LOCALE_CHANGE_EVENT, sync);
    window.addEventListener(LOCALE_BUNDLE_EVENT, onBundleLoaded);
    return () => {
      window.removeEventListener('languagechange', sync);
      window.removeEventListener('popstate', sync);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(LOCALE_CHANGE_EVENT, sync);
      window.removeEventListener(LOCALE_BUNDLE_EVENT, onBundleLoaded);
    };
  }, []);

  const t = useCallback(
    (en: string, ko: string): string => translate(lang, en, ko),
    [lang, version],
  );

  return {
    lang,
    preference,
    intlLocale: getIntlLocale(lang),
    setLocale: setUiLocale,
    setPreference: setLocalePreference,
    t,
  };
}
