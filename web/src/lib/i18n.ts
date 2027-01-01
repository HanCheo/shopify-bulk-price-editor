import { useEffect, useState } from 'react';

export type UiLocale = 'en' | 'ko';

function normalizeLocale(raw?: string | null): UiLocale | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'ko') return 'ko';
  if (base === 'en') return 'en';
  return null;
}

export function detectUiLocale(): UiLocale {
  if (typeof window === 'undefined') return 'en';

  // 1. Shopify Admin App Bridge runtime config locale
  const shopifyConfigLocale = normalizeLocale(window.shopify?.config?.locale);
  if (shopifyConfigLocale) return shopifyConfigLocale;

  // 2. Shopify Admin iframe query param (?locale=ko or ?locale=ko-KR)
  const queryLocale = normalizeLocale(new URLSearchParams(window.location.search).get('locale'));
  if (queryLocale) return queryLocale;

  // 3. Browser language preference
  const browserCandidates = [
    ...(navigator.languages ?? []),
    navigator.language,
  ];
  for (const candidate of browserCandidates) {
    const normalized = normalizeLocale(candidate);
    if (normalized) return normalized;
  }

  return 'en';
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
    window.addEventListener('languagechange', sync);
    return () => window.removeEventListener('languagechange', sync);
  }, []);

  const t = (en: string, ko: string): string => (lang === 'ko' ? ko : en);

  return {
    lang,
    intlLocale: lang === 'ko' ? 'ko-KR' : 'en-US',
    t,
  };
}
