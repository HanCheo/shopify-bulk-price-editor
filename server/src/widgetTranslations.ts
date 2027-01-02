import { shopifyGraphql } from './shopify.js';
import { ValidationError } from './types.js';

export interface WidgetLocaleStrings {
  savePercent?: string;
  saveAmount?: string;
  saveBoth?: string;
  headline?: string;
  expiredMessage?: string;
  days?: string;
  hours?: string;
  minutes?: string;
  seconds?: string;
  daysShort?: string;
  hoursShort?: string;
  minutesShort?: string;
  secondsShort?: string;
}

export interface ShopLocaleInfo {
  locale: string;
  name: string;
  primary: boolean;
  published: boolean;
}

export type WidgetTranslationsMap = Record<string, WidgetLocaleStrings>;

export interface WidgetTranslationsResponse {
  shopLocales: ShopLocaleInfo[];
  translations: WidgetTranslationsMap;
  hasLocaleScope: boolean;
}

export const WIDGET_TRANSLATIONS_NAMESPACE = 'inkbevel_widgets';
export const WIDGET_TRANSLATIONS_KEY = 'translations';
export const MAX_TRANSLATION_LOCALES = 50;
export const MAX_TRANSLATION_STRING_LENGTH = 120;
export const MAX_TRANSLATIONS_BYTES = 32_768;

const LOCALE_KEY_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/;

const WIDGET_LOCALE_STRING_KEYS: readonly (keyof WidgetLocaleStrings)[] = [
  'savePercent',
  'saveAmount',
  'saveBoth',
  'headline',
  'expiredMessage',
  'days',
  'hours',
  'minutes',
  'seconds',
  'daysShort',
  'hoursShort',
  'minutesShort',
  'secondsShort',
] as const;

const ALLOWED_KEY_SET = new Set<string>(WIDGET_LOCALE_STRING_KEYS);

const DEMO_SHOP_LOCALES: readonly ShopLocaleInfo[] = [
  { locale: 'en', name: 'English', primary: true, published: true },
  { locale: 'ko', name: 'Korean', primary: false, published: true },
  { locale: 'ja', name: 'Japanese', primary: false, published: true },
  { locale: 'es', name: 'Spanish', primary: false, published: true },
  { locale: 'fr', name: 'French', primary: false, published: true },
  { locale: 'de', name: 'German', primary: false, published: true },
];

// shortcut: in-memory demo translations map resets on restart; only used in sandbox mode without a live shop session
let demoWidgetTranslations: WidgetTranslationsMap = {};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneTranslations(map: WidgetTranslationsMap): WidgetTranslationsMap {
  const out: WidgetTranslationsMap = {};
  for (const [locale, strings] of Object.entries(map)) {
    out[locale] = { ...strings };
  }
  return out;
}

export function getDemoWidgetTranslationsResponse(): WidgetTranslationsResponse {
  return {
    shopLocales: DEMO_SHOP_LOCALES.map((loc) => ({ ...loc })),
    translations: cloneTranslations(demoWidgetTranslations),
    hasLocaleScope: true,
  };
}

export function saveDemoWidgetTranslations(translations: WidgetTranslationsMap): WidgetTranslationsMap {
  demoWidgetTranslations = cloneTranslations(translations);
  return cloneTranslations(demoWidgetTranslations);
}

export function validateWidgetTranslationsInput(body: unknown): WidgetTranslationsMap {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  const rawTranslations = body.translations;
  if (!isPlainObject(rawTranslations)) {
    throw new ValidationError('translations must be a plain object');
  }

  const localeEntries = Object.entries(rawTranslations);
  if (localeEntries.length > MAX_TRANSLATION_LOCALES) {
    throw new ValidationError(`translations can contain at most ${MAX_TRANSLATION_LOCALES} locales`);
  }

  const sanitized: WidgetTranslationsMap = {};
  for (const [locale, rawStrings] of localeEntries) {
    if (!LOCALE_KEY_RE.test(locale)) {
      throw new ValidationError(`Invalid locale key: ${locale}`);
    }
    if (!isPlainObject(rawStrings)) {
      throw new ValidationError(`Translations for locale "${locale}" must be an object`);
    }

    const cleanStrings: WidgetLocaleStrings = {};
    for (const [field, value] of Object.entries(rawStrings)) {
      if (!ALLOWED_KEY_SET.has(field)) {
        throw new ValidationError(`Unknown translation key "${field}" for locale "${locale}"`);
      }
      if (typeof value !== 'string') {
        throw new ValidationError(`Translation "${locale}.${field}" must be a string`);
      }
      const trimmed = value.trim();
      if (!trimmed) continue;
      if (trimmed.length > MAX_TRANSLATION_STRING_LENGTH) {
        throw new ValidationError(
          `Translation "${locale}.${field}" exceeds ${MAX_TRANSLATION_STRING_LENGTH} characters`,
        );
      }
      cleanStrings[field as keyof WidgetLocaleStrings] = trimmed;
    }

    if (Object.keys(cleanStrings).length > 0) {
      sanitized[locale] = cleanStrings;
    }
  }

  const byteSize = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
  if (byteSize > MAX_TRANSLATIONS_BYTES) {
    throw new ValidationError(
      `Serialized translations exceed maximum size of ${MAX_TRANSLATIONS_BYTES} bytes`,
    );
  }

  return sanitized;
}

export function parseStoredWidgetTranslations(raw: string | null | undefined): WidgetTranslationsMap {
  if (!raw || typeof raw !== 'string') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isPlainObject(parsed)) return {};

  const out: WidgetTranslationsMap = {};
  for (const [locale, rawStrings] of Object.entries(parsed)) {
    if (!LOCALE_KEY_RE.test(locale) || !isPlainObject(rawStrings)) continue;
    const cleanStrings: WidgetLocaleStrings = {};
    for (const [field, value] of Object.entries(rawStrings)) {
      if (!ALLOWED_KEY_SET.has(field) || typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed) {
        cleanStrings[field as keyof WidgetLocaleStrings] = trimmed;
      }
    }
    if (Object.keys(cleanStrings).length > 0) {
      out[locale] = cleanStrings;
    }
  }
  return out;
}

export async function fetchWidgetTranslationsFromShopify(
  shop: string,
  accessToken: string,
): Promise<WidgetTranslationsResponse> {
  const metafieldQuery = `
    query WidgetTranslationsMetafield {
      currentAppInstallation {
        id
        metafield(namespace: "${WIDGET_TRANSLATIONS_NAMESPACE}", key: "${WIDGET_TRANSLATIONS_KEY}") {
          value
        }
      }
    }
  `;

  const localesQuery = `
    query ShopLocales {
      shopLocales {
        locale
        name
        primary
        published
      }
    }
  `;

  const [metafieldData, localesResult] = await Promise.all([
    shopifyGraphql<{
      currentAppInstallation: {
        id: string;
        metafield: { value: string } | null;
      } | null;
    }>(shop, accessToken, metafieldQuery),
    (async (): Promise<{ shopLocales: ShopLocaleInfo[]; hasLocaleScope: boolean }> => {
      try {
        const data = await shopifyGraphql<{
          shopLocales: Array<{
            locale: string;
            name: string;
            primary: boolean;
            published: boolean;
          }>;
        }>(shop, accessToken, localesQuery);
        return {
          shopLocales: (data.shopLocales ?? []).map((loc) => ({
            locale: loc.locale,
            name: loc.name,
            primary: Boolean(loc.primary),
            published: Boolean(loc.published),
          })),
          hasLocaleScope: true,
        };
      } catch {
        // Missing read_locales scope or transient error must not fail widget translations read
        return { shopLocales: [], hasLocaleScope: false };
      }
    })(),
  ]);

  const translations = parseStoredWidgetTranslations(
    metafieldData.currentAppInstallation?.metafield?.value,
  );

  return {
    shopLocales: localesResult.shopLocales,
    translations,
    hasLocaleScope: localesResult.hasLocaleScope,
  };
}

export async function saveWidgetTranslationsToShopify(
  shop: string,
  accessToken: string,
  sanitized: WidgetTranslationsMap,
): Promise<WidgetTranslationsMap> {
  const installationQuery = `
    query CurrentAppInstallationId {
      currentAppInstallation {
        id
      }
    }
  `;
  const installationData = await shopifyGraphql<{
    currentAppInstallation: { id: string } | null;
  }>(shop, accessToken, installationQuery);
  const ownerId = installationData.currentAppInstallation?.id;
  if (!ownerId) {
    throw new Error('Unable to resolve currentAppInstallation id');
  }

  const mutation = `
    mutation WidgetTranslationsSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          namespace
          key
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const res = await shopifyGraphql<{
    metafieldsSet: {
      metafields: Array<{ id: string; namespace: string; key: string }> | null;
      userErrors: Array<{ field?: string[] | null; message: string; code?: string | null }>;
    };
  }>(shop, accessToken, mutation, {
    metafields: [
      {
        ownerId,
        namespace: WIDGET_TRANSLATIONS_NAMESPACE,
        key: WIDGET_TRANSLATIONS_KEY,
        type: 'json',
        value: JSON.stringify(sanitized),
      },
    ],
  });

  const errs = res.metafieldsSet.userErrors ?? [];
  if (errs.length > 0) {
    throw new Error(
      errs.map((e) => (e.code ? `[${e.code}] ${e.message}` : e.message)).join('; '),
    );
  }

  return sanitized;
}
