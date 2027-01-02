import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  detectAutoLocale,
  formatDateTime,
  hasUrlLocaleOverride,
  LOCALE_NATIVE_LABELS,
  SUPPORTED_LOCALES,
  useLocale,
  type LocalePreference,
  type SupportedLocale,
} from '../lib/i18n';
import { formatMoney, summarizePriceRule } from '../lib/priceEngine';
import {
  fetchWidgetTranslations,
  isEmbeddedShopify,
  isSettingsBackendEnabled,
  saveShopSettings,
  saveWidgetTranslations,
} from '../lib/storeClient';
import type {
  PlanKey,
  PlanLimits,
  PriceRule,
  ShopLocaleInfo,
  WidgetLocaleStrings,
  WidgetTranslationsMap,
} from '../types';
import { PolarisBanner, PolarisSelect, PolarisTextField } from './PolarisPrimitives';

interface Props {
  mode: 'live' | 'sandbox';
  shop: string;
  currencyCode: string;
  plan: PlanKey;
  limits: PlanLimits;
  onOpenPlans: () => void;
}

const PREVIEW_RULE: PriceRule = {
  op: 'decrease_pct',
  value: 20,
  compareAtMode: 'move_current',
  compareAtPct: 25,
  rounding: '99',
  marginFloorPct: 25,
  marginFloorMode: 'clamp',
  unitCostOp: 'keep',
  unitCostValue: 0,
};

const CUSTOM_LOCALE_OPTION = '__custom__';

const NATIVE_LABEL_BY_LOWER: Record<string, string> = Object.fromEntries(
  SUPPORTED_LOCALES.map((code) => [code.toLowerCase(), LOCALE_NATIVE_LABELS[code]]),
);

const CANONICAL_CODE_BY_LOWER: Record<string, SupportedLocale> = Object.fromEntries(
  SUPPORTED_LOCALES.map((code) => [code.toLowerCase(), code]),
);

const WIDGET_FIELDS: readonly (keyof WidgetLocaleStrings)[] = [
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
];

function normalizeCustomLocaleCode(raw: string): string | null {
  const cleaned = raw.trim().replace(/_/g, '-');
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(cleaned)) return null;
  const canonical = CANONICAL_CODE_BY_LOWER[cleaned.toLowerCase()];
  if (canonical) return canonical;
  const parts = cleaned.split('-');
  if (parts.length === 1) return parts[0].toLowerCase();
  const [primary, sub] = parts;
  const formattedSub =
    sub.length === 2
      ? sub.toUpperCase()
      : sub.length === 4
        ? `${sub[0].toUpperCase()}${sub.slice(1).toLowerCase()}`
        : sub.toUpperCase();
  return `${primary.toLowerCase()}-${formattedSub}`;
}

function getLocaleLabel(code: string, shopName: string | undefined, intlLocale: string): string {
  const native = NATIVE_LABEL_BY_LOWER[code.toLowerCase()];
  if (native) return native;
  if (shopName) return shopName;
  try {
    const display = new Intl.DisplayNames([intlLocale], { type: 'language' }).of(code);
    if (display && display.toLowerCase() !== code.toLowerCase()) return display;
  } catch {
    // Fallback to raw code when DisplayNames does not recognize the tag.
  }
  return code.toUpperCase();
}

function hasAnyWidgetValue(entry?: WidgetLocaleStrings): boolean {
  if (!entry) return false;
  return WIDGET_FIELDS.some((key) => Boolean(entry[key]?.trim()));
}

function serializeWidgetTranslations(map: WidgetTranslationsMap): string {
  const normalized: Record<string, Record<string, string>> = {};
  for (const code of Object.keys(map).sort()) {
    const entry = map[code];
    if (!entry) continue;
    const fields: Record<string, string> = {};
    for (const key of WIDGET_FIELDS) {
      const val = entry[key]?.trim();
      if (val) fields[key] = val;
    }
    if (Object.keys(fields).length > 0) normalized[code] = fields;
  }
  return JSON.stringify(normalized);
}

export function SettingsView({
  mode,
  shop,
  currencyCode,
  limits,
  onOpenPlans,
}: Props) {
  const { lang, preference, intlLocale, setPreference, t } = useLocale();
  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<{
    kind: 'ok' | 'error';
    text: string;
    failedPreference?: LocalePreference;
  } | null>(null);
  const [previewTimestamp] = useState(() => new Date().toISOString());

  // Storefront widget translations state
  const [shopLocales, setShopLocales] = useState<ShopLocaleInfo[]>([]);
  const [hasLocaleScope, setHasLocaleScope] = useState(true);
  const [savedWidgets, setSavedWidgets] = useState<WidgetTranslationsMap>({});
  const [draftWidgets, setDraftWidgets] = useState<WidgetTranslationsMap>({});
  const [addedLocales, setAddedLocales] = useState<string[]>([]);
  const [selectedWidgetLocale, setSelectedWidgetLocale] = useState<string>(lang);
  const [loadingWidgets, setLoadingWidgets] = useState(true);
  const [widgetLoadError, setWidgetLoadError] = useState(false);
  const [savingWidgets, setSavingWidgets] = useState(false);
  const [widgetBanner, setWidgetBanner] = useState<{
    kind: 'ok' | 'error';
    text: string;
    canRetry?: boolean;
  } | null>(null);
  const [addingLanguage, setAddingLanguage] = useState(false);
  const [addSelectValue, setAddSelectValue] = useState<string>('');
  const [customLocaleInput, setCustomLocaleInput] = useState('');
  const [customLocaleError, setCustomLocaleError] = useState<string | null>(null);

  const persistRemote = isEmbeddedShopify() || isSettingsBackendEnabled();
  const autoLocale = detectAutoLocale();
  const urlOverride = hasUrlLocaleOverride();

  const languageOptions = useMemo(
    () => [
      {
        value: 'auto',
        label: t('Auto (Follow Shopify / Browser)', '자동 (Shopify / 브라우저 따름)'),
      },
      ...SUPPORTED_LOCALES.map((code) => ({
        value: code,
        label: LOCALE_NATIVE_LABELS[code],
      })),
    ],
    [t],
  );

  const loadWidgetData = useCallback(async () => {
    setLoadingWidgets(true);
    setWidgetLoadError(false);
    try {
      const res = await fetchWidgetTranslations();
      setShopLocales(res.shopLocales);
      setHasLocaleScope(res.hasLocaleScope);
      setSavedWidgets(res.translations);
      setDraftWidgets(res.translations);
      const primary =
        res.shopLocales.find((item) => item.primary)?.locale ||
        res.shopLocales[0]?.locale ||
        Object.keys(res.translations)[0] ||
        lang;
      setSelectedWidgetLocale(primary);
    } catch {
      setWidgetLoadError(true);
    } finally {
      setLoadingWidgets(false);
    }
  }, [lang]);

  useEffect(() => {
    void loadWidgetData();
  }, []);

  const visibleWidgetLocales = useMemo(() => {
    const items: Array<{ locale: string; name?: string; primary: boolean; detected: boolean }> = [];
    const seen = new Set<string>();

    const sortedShop = [...shopLocales].sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)));
    for (const entry of sortedShop) {
      const key = entry.locale.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        locale: entry.locale,
        name: entry.name,
        primary: Boolean(entry.primary),
        detected: true,
      });
    }

    const extraKeys = [
      ...Object.keys(savedWidgets),
      ...Object.keys(draftWidgets),
      ...addedLocales,
    ];
    for (const code of extraKeys) {
      const key = code.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ locale: code, primary: false, detected: false });
    }

    if (items.length === 0) {
      items.push({
        locale: lang,
        name: LOCALE_NATIVE_LABELS[lang],
        primary: false,
        detected: false,
      });
    }
    return items;
  }, [shopLocales, savedWidgets, draftWidgets, addedLocales, lang]);

  useEffect(() => {
    if (
      visibleWidgetLocales.length > 0 &&
      !visibleWidgetLocales.some((item) => item.locale === selectedWidgetLocale)
    ) {
      setSelectedWidgetLocale(visibleWidgetLocales[0].locale);
    }
  }, [visibleWidgetLocales, selectedWidgetLocale]);

  const addableLanguageOptions = useMemo(() => {
    const existing = new Set(visibleWidgetLocales.map((item) => item.locale.toLowerCase()));
    const options: Array<{ value: string; label: string }> = SUPPORTED_LOCALES.filter(
      (code) => !existing.has(code.toLowerCase()),
    ).map((code) => ({
      value: code,
      label: `${LOCALE_NATIVE_LABELS[code]} (${code})`,
    }));
    options.push({
      value: CUSTOM_LOCALE_OPTION,
      label: t('Other language code…', '다른 언어 코드 직접 입력…'),
    });
    return options;
  }, [visibleWidgetLocales, t]);

  const customizedLocaleCount = useMemo(() => {
    let count = 0;
    for (const entry of Object.values(draftWidgets)) {
      if (hasAnyWidgetValue(entry)) count += 1;
    }
    return count;
  }, [draftWidgets]);

  const hasUnsavedWidgetChanges = useMemo(
    () => serializeWidgetTranslations(draftWidgets) !== serializeWidgetTranslations(savedWidgets),
    [draftWidgets, savedWidgets],
  );

  const activeWidgetStrings: WidgetLocaleStrings = draftWidgets[selectedWidgetLocale] ?? {};
  const activeLanguageHasOverrides = hasAnyWidgetValue(activeWidgetStrings);

  function updateWidgetField(field: keyof WidgetLocaleStrings, value: string) {
    setWidgetBanner(null);
    setDraftWidgets((prev) => ({
      ...prev,
      [selectedWidgetLocale]: {
        ...(prev[selectedWidgetLocale] ?? {}),
        [field]: value,
      },
    }));
  }

  function handleResetActiveLanguage() {
    setWidgetBanner(null);
    setDraftWidgets((prev) => {
      const next = { ...prev };
      delete next[selectedWidgetLocale];
      return next;
    });
  }

  function openAddLanguage() {
    setCustomLocaleError(null);
    setCustomLocaleInput('');
    setAddSelectValue(addableLanguageOptions[0]?.value ?? CUSTOM_LOCALE_OPTION);
    setAddingLanguage(true);
  }

  function confirmAddLanguage() {
    const targetRaw =
      addSelectValue === CUSTOM_LOCALE_OPTION ? customLocaleInput : addSelectValue;
    const normalized = normalizeCustomLocaleCode(targetRaw);
    if (!normalized) {
      setCustomLocaleError(
        t(
          'Enter a valid language code such as ar, he, el, or pt-BR.',
          'ar, he, el, pt-BR 같은 올바른 언어 코드를 입력하세요.',
        ),
      );
      return;
    }
    const existing = visibleWidgetLocales.find(
      (item) => item.locale.toLowerCase() === normalized.toLowerCase(),
    );
    if (existing) {
      setCustomLocaleError(
        t('This language is already in the list.', '이미 목록에 있는 언어입니다.'),
      );
      setSelectedWidgetLocale(existing.locale);
      return;
    }
    setAddedLocales((prev) => [...prev, normalized]);
    setSelectedWidgetLocale(normalized);
    setAddingLanguage(false);
    setCustomLocaleInput('');
    setCustomLocaleError(null);
  }

  async function handleSaveWidgetTranslations() {
    setSavingWidgets(true);
    setWidgetBanner(null);
    try {
      const result = await saveWidgetTranslations(draftWidgets);
      setSavedWidgets(result.translations);
      setDraftWidgets(result.translations);
      setWidgetBanner({
        kind: 'ok',
        text: result.persistedRemotely
          ? t(
              'Storefront translations saved for this store.',
              '이 스토어의 스토어프런트 번역이 저장되었습니다.',
            )
          : t(
              'Storefront translations saved in this browser.',
              '이 브라우저에 스토어프런트 번역이 저장되었습니다.',
            ),
      });
    } catch {
      setWidgetBanner({
        kind: 'error',
        text: t(
          'Could not save storefront translations. Please try again.',
          '스토어프런트 번역을 저장할 수 없습니다. 다시 시도해 주세요.',
        ),
        canRetry: true,
      });
    } finally {
      setSavingWidgets(false);
    }
  }

  async function persistPreference(next: LocalePreference) {
    setPreference(next);
    setSaveBanner(null);

    if (!persistRemote) {
      setSaveBanner({
        kind: 'ok',
        text: t(
          'Language preference saved in this browser.',
          '이 브라우저에 언어 설정이 저장되었습니다.',
        ),
      });
      return;
    }

    setSaving(true);
    try {
      const result = await saveShopSettings(next);
      setSaveBanner({
        kind: 'ok',
        text: result.persistedRemotely
          ? t(
              'Language preference saved for this store.',
              '이 스토어의 언어 설정이 저장되었습니다.',
            )
          : t(
              'Language preference saved in this browser.',
              '이 브라우저에 언어 설정이 저장되었습니다.',
            ),
      });
    } catch {
      setSaveBanner({
        kind: 'error',
        text: t('Unable to save language preference.', '언어 설정을 저장할 수 없습니다.'),
        failedPreference: next,
      });
    } finally {
      setSaving(false);
    }
  }

  const activeSourceLabel = urlOverride
    ? t('URL override', 'URL 지정')
    : preference === 'auto'
      ? t('Auto-detected', '자동 감지됨')
      : persistRemote
        ? t('Saved for this store', '스토어에 저장됨')
        : t('Saved in this browser', '브라우저에 저장됨');

  const resolvedLanguageDisplay = `${LOCALE_NATIVE_LABELS[lang]} (${lang.toUpperCase()})`;
  const previewRuleSummary = summarizePriceRule(PREVIEW_RULE, currencyCode, lang);

  return (
    <div className="settings-layout">
      <s-section accessibilityLabel={t('Settings configuration', '설정 구성')}>
        <div className="form-stack">
          <div className="table-toolbar-row">
            <s-heading>{t('Language & Localization', '언어 및 현지화')}</s-heading>
            <s-badge tone="info">
              {preference === 'auto' && !urlOverride
                ? `${t('Auto', '자동')} → ${resolvedLanguageDisplay}`
                : resolvedLanguageDisplay}
            </s-badge>
          </div>

          <s-paragraph color="subdued">
            {t(
              'Choose how Inkbevel Bulk Editor displays labels, dates, and summaries. Selecting Auto follows your Shopify Admin or browser language.',
              'Inkbevel Bulk Editor의 라벨, 날짜, 요약 표시 언어를 선택하세요. 자동을 선택하면 Shopify 관리자 또는 브라우저 언어를 따릅니다.',
            )}
          </s-paragraph>

          <div className="settings-control-row">
            <div className="settings-select-wrap">
              <PolarisSelect
                id="settings-locale-select"
                label={t('Display language', '표시 언어')}
                value={preference}
                disabled={saving}
                options={languageOptions}
                onChange={(val) => {
                  void persistPreference(val as LocalePreference);
                }}
              />
            </div>

            <div className="settings-active-meta">
              <s-text color="subdued">{t('Active language', '적용 중인 언어')}</s-text>
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-text type="strong">{resolvedLanguageDisplay}</s-text>
                <s-badge tone={urlOverride ? 'caution' : 'neutral'}>{activeSourceLabel}</s-badge>
              </s-stack>
            </div>
          </div>

          {saving && (
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-spinner
                size="base"
                accessibilityLabel={t('Saving language preference…', '언어 설정을 저장하는 중…')}
              />
              <s-text color="subdued">
                {t('Saving language preference…', '언어 설정을 저장하는 중…')}
              </s-text>
            </s-stack>
          )}

          {saveBanner && (
            <PolarisBanner
              tone={saveBanner.kind === 'error' ? 'critical' : 'success'}
              onDismiss={() => setSaveBanner(null)}
              action={
                saveBanner.kind === 'error' && saveBanner.failedPreference
                  ? {
                      content: t('Retry', '다시 시도'),
                      onAction: () => {
                        if (saveBanner.failedPreference) {
                          void persistPreference(saveBanner.failedPreference);
                        }
                      },
                    }
                  : undefined
              }
            >
              <s-paragraph>{saveBanner.text}</s-paragraph>
            </PolarisBanner>
          )}

          <s-divider />

          <s-stack direction="block" gap="small">
            <s-text type="strong">{t('Live preview', '실시간 미리보기')}</s-text>
            <div className="settings-preview-box">
              <div className="settings-preview-row">
                <s-text color="subdued">{t('Rule summary', '규칙 요약')}</s-text>
                <s-text fontVariantNumeric="tabular-nums">{previewRuleSummary}</s-text>
              </div>
              <div className="settings-preview-row">
                <s-text color="subdued">{t('Date & time', '날짜 및 시각')}</s-text>
                <s-text fontVariantNumeric="tabular-nums">
                  {formatDateTime(previewTimestamp, lang)}
                </s-text>
              </div>
              <div className="settings-preview-row">
                <s-text color="subdued">{t('Currency format', '통화 형식')}</s-text>
                <s-text fontVariantNumeric="tabular-nums">
                  {formatMoney(49.99, currencyCode, intlLocale)}
                </s-text>
              </div>
            </div>
          </s-stack>
        </div>
      </s-section>

      <s-section accessibilityLabel={t('Store and app details', '스토어 및 앱 상세 정보')}>
        <div className="form-stack">
          <s-stack direction="block" gap="small-300">
            <s-heading>{t('Store & App Info', '스토어 및 앱 정보')}</s-heading>
            <s-paragraph color="subdued">
              {t(
                'Read-only workspace details for this session.',
                '현재 세션의 읽기 전용 워크스페이스 정보입니다.',
              )}
            </s-paragraph>
          </s-stack>

          <dl className="settings-info-list">
            <div className="settings-info-row">
              <dt className="settings-info-term">{t('Workspace mode', '워크스페이스 모드')}</dt>
              <dd className="settings-info-value">
                <s-badge tone={mode === 'live' ? 'success' : 'caution'}>
                  {mode === 'live'
                    ? t('Connected Store', '연결된 스토어')
                    : t('Interactive Sandbox', '인터랙티브 샌드박스')}
                </s-badge>
              </dd>
            </div>

            <div className="settings-info-row">
              <dt className="settings-info-term">{t('Shop domain', '스토어 도메인')}</dt>
              <dd className="settings-info-value">
                <span className="mono">{shop}</span>
              </dd>
            </div>

            <div className="settings-info-row">
              <dt className="settings-info-term">
                {t('Resolved active locale', '적용된 활성 로케일')}
              </dt>
              <dd className="settings-info-value tabular">
                {LOCALE_NATIVE_LABELS[lang]} ({lang} · {intlLocale})
                {preference === 'auto' && !urlOverride
                  ? ` · ${t('Auto', '자동')}: ${LOCALE_NATIVE_LABELS[autoLocale]}`
                  : ''}
              </dd>
            </div>

            <div className="settings-info-row">
              <dt className="settings-info-term">{t('Current plan tier', '현재 요금제')}</dt>
              <dd className="settings-info-value settings-info-inline">
                <span>{limits.name}</span>
                <s-button variant="tertiary" onClick={onOpenPlans}>
                  {t('Manage plan', '플랜 관리')}
                </s-button>
              </dd>
            </div>

            <div className="settings-info-row">
              <dt className="settings-info-term">{t('Support', '고객 지원')}</dt>
              <dd className="settings-info-value">
                <s-link href="mailto:support@inkbevel.com">support@inkbevel.com</s-link>
              </dd>
            </div>
          </dl>
        </div>
      </s-section>

      <div className="settings-full-span">
        <s-section
          accessibilityLabel={t('Storefront widget translations', '스토어프런트 위젯 번역')}
        >
          <div className="form-stack">
            <div className="table-toolbar-row">
              <s-heading>
                {t('Storefront Widget Translations', '스토어프런트 위젯 번역')}
              </s-heading>
              <s-stack direction="inline" gap="small-200" alignItems="center">
                {hasUnsavedWidgetChanges && (
                  <s-badge tone="caution">{t('Unsaved changes', '저장되지 않은 변경 사항')}</s-badge>
                )}
                <s-badge tone={customizedLocaleCount > 0 ? 'info' : 'neutral'}>
                  {customizedLocaleCount > 0
                    ? t(`${customizedLocaleCount} customized`, `${customizedLocaleCount}개 언어 맞춤 설정됨`)
                    : t('Default text', '기본 문구')}
                </s-badge>
              </s-stack>
            </div>

            <s-stack direction="block" gap="small-300">
              <s-paragraph color="subdued">
                {t(
                  'Customize Sale Badge and Countdown Timer text for any language in your store. Leave a field blank to use the built-in default for that language.',
                  '스토어의 모든 언어에 맞게 세일 배지와 카운트다운 타이머 문구를 맞춤 설정하세요. 비워 두면 해당 언어의 기본 번역이 사용됩니다.',
                )}
              </s-paragraph>
              <s-text color="subdued">
                {t(
                  'Works alongside Shopify Translate & Adapt.',
                  'Shopify Translate & Adapt와 함께 사용할 수 있습니다.',
                )}
              </s-text>
            </s-stack>

            {widgetLoadError && (
              <PolarisBanner
                tone="critical"
                action={{
                  content: t('Retry', '다시 시도'),
                  onAction: () => {
                    void loadWidgetData();
                  },
                }}
              >
                <s-paragraph>
                  {t(
                    'Could not load storefront translations. Please try again.',
                    '스토어프런트 번역을 불러올 수 없습니다. 다시 시도해 주세요.',
                  )}
                </s-paragraph>
              </PolarisBanner>
            )}

            {widgetBanner && (
              <PolarisBanner
                tone={widgetBanner.kind === 'error' ? 'critical' : 'success'}
                onDismiss={() => setWidgetBanner(null)}
                action={
                  widgetBanner.canRetry
                    ? {
                        content: t('Retry', '다시 시도'),
                        onAction: () => {
                          void handleSaveWidgetTranslations();
                        },
                      }
                    : undefined
                }
              >
                <s-paragraph>{widgetBanner.text}</s-paragraph>
              </PolarisBanner>
            )}

            {loadingWidgets ? (
              <div
                className="widget-skeleton"
                aria-busy="true"
                aria-label={t('Loading storefront translations', '스토어프런트 번역 불러오는 중')}
              >
                <div className="widget-skeleton-pills">
                  <div className="skeleton-bar" style={{ width: '108px', height: '30px' }} />
                  <div className="skeleton-bar" style={{ width: '96px', height: '30px' }} />
                  <div className="skeleton-bar" style={{ width: '104px', height: '30px' }} />
                </div>
                <div className="widget-fields-3">
                  <div className="skeleton-bar" style={{ width: '100%', height: '36px' }} />
                  <div className="skeleton-bar" style={{ width: '100%', height: '36px' }} />
                  <div className="skeleton-bar" style={{ width: '100%', height: '36px' }} />
                </div>
                <div className="form-grid-2">
                  <div className="skeleton-bar" style={{ width: '100%', height: '36px' }} />
                  <div className="skeleton-bar" style={{ width: '100%', height: '36px' }} />
                </div>
              </div>
            ) : (
              <>
                {!hasLocaleScope && (
                  <s-text color="subdued">
                    {t(
                      'Add any storefront language below to customize its text.',
                      '아래에서 스토어프런트 언어를 추가해 문구를 맞춤 설정하세요.',
                    )}
                  </s-text>
                )}

                <div className="widget-lang-bar" role="group" aria-label={t('Choose language', '언어 선택')}>
                  {visibleWidgetLocales.map((item) => {
                    const isSelected = item.locale === selectedWidgetLocale;
                    const isCustomized = hasAnyWidgetValue(draftWidgets[item.locale]);
                    const label = getLocaleLabel(item.locale, item.name, intlLocale);
                    return (
                      <button
                        key={item.locale}
                        type="button"
                        className={`widget-lang-pill${isSelected ? ' widget-lang-pill--active' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedWidgetLocale(item.locale);
                          setWidgetBanner(null);
                        }}
                      >
                        <span className="widget-lang-pill-label">{label}</span>
                        <span className="widget-lang-pill-code">{item.locale}</span>
                        {item.primary && (
                          <span className="widget-lang-pill-meta">{t('Primary', '기본')}</span>
                        )}
                        {isCustomized && (
                          <span
                            className="widget-lang-pill-dot"
                            aria-label={t('Customized', '맞춤 설정됨')}
                            title={t('Customized', '맞춤 설정됨')}
                          />
                        )}
                      </button>
                    );
                  })}

                  {!addingLanguage && (
                    <s-button
                      variant="secondary"
                      icon="plus"
                      onClick={openAddLanguage}
                    >
                      {t('Add language', '언어 추가')}
                    </s-button>
                  )}
                </div>

                {addingLanguage && (
                  <div className="widget-add-row">
                    <div className="widget-add-select">
                      <PolarisSelect
                        id="widget-add-locale-select"
                        label={t('Add another language', '다른 언어 추가')}
                        value={addSelectValue}
                        options={addableLanguageOptions}
                        onChange={(val) => {
                          setAddSelectValue(val);
                          setCustomLocaleError(null);
                        }}
                      />
                    </div>

                    {addSelectValue === CUSTOM_LOCALE_OPTION && (
                      <div className="widget-add-custom">
                        <PolarisTextField
                          id="widget-custom-locale-code"
                          label={t(
                            'Language code (e.g. ar, he, el, ro, uk)',
                            '언어 코드 (예: ar, he, el, ro, uk)',
                          )}
                          value={customLocaleInput}
                          placeholder="ar"
                          error={customLocaleError ?? undefined}
                          onChange={(val) => {
                            setCustomLocaleInput(val);
                            if (customLocaleError) setCustomLocaleError(null);
                          }}
                          onEnter={confirmAddLanguage}
                        />
                      </div>
                    )}

                    <div className="widget-add-actions">
                      <s-button variant="primary" onClick={confirmAddLanguage}>
                        {t('Add', '추가')}
                      </s-button>
                      <s-button
                        variant="tertiary"
                        onClick={() => {
                          setAddingLanguage(false);
                          setCustomLocaleError(null);
                        }}
                      >
                        {t('Cancel', '취소')}
                      </s-button>
                    </div>
                  </div>
                )}

                {addingLanguage && addSelectValue !== CUSTOM_LOCALE_OPTION && customLocaleError && (
                  <s-text tone="critical">{customLocaleError}</s-text>
                )}

                <s-divider />

                <div className="widget-form-section">
                  <s-stack direction="block" gap="small-300">
                    <s-text type="strong">{t('Sale Badge', '세일 배지')}</s-text>
                    <s-text color="subdued">
                      {t(
                        'Keep {{ percent }} and {{ amount }} in place so live discount values fill in automatically.',
                        '실제 할인 값이 자동으로 채워지도록 {{ percent }}와 {{ amount }}는 그대로 두세요.',
                      )}
                    </s-text>
                  </s-stack>

                  <div className="widget-fields-3">
                    <PolarisTextField
                      id="widget-save-percent"
                      label={t('Percentage off', '할인율 표시')}
                      value={activeWidgetStrings.savePercent ?? ''}
                      placeholder="Save {{ percent }}%"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('savePercent', val)}
                    />
                    <PolarisTextField
                      id="widget-save-amount"
                      label={t('Amount off', '할인 금액 표시')}
                      value={activeWidgetStrings.saveAmount ?? ''}
                      placeholder="Save {{ amount }}"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('saveAmount', val)}
                    />
                    <PolarisTextField
                      id="widget-save-both"
                      label={t('Percentage and amount', '할인율 및 금액 함께 표시')}
                      value={activeWidgetStrings.saveBoth ?? ''}
                      placeholder="Save {{ percent }}% ({{ amount }})"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('saveBoth', val)}
                    />
                  </div>
                </div>

                <s-divider />

                <div className="widget-form-section">
                  <s-text type="strong">{t('Countdown Timer', '카운트다운 타이머')}</s-text>

                  <div className="form-grid-2">
                    <PolarisTextField
                      id="widget-timer-headline"
                      label={t('Headline', '제목 문구')}
                      value={activeWidgetStrings.headline ?? ''}
                      placeholder="Sale ends in"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('headline', val)}
                    />
                    <PolarisTextField
                      id="widget-timer-expired"
                      label={t('Expired message', '종료 안내 문구')}
                      value={activeWidgetStrings.expiredMessage ?? ''}
                      placeholder="This offer has ended"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('expiredMessage', val)}
                    />
                  </div>

                  <div className="widget-units-4">
                    <PolarisTextField
                      id="widget-unit-days"
                      label={t('Days', '일')}
                      value={activeWidgetStrings.days ?? ''}
                      placeholder="Days"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('days', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-hours"
                      label={t('Hours', '시간')}
                      value={activeWidgetStrings.hours ?? ''}
                      placeholder="Hrs"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('hours', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-minutes"
                      label={t('Minutes', '분')}
                      value={activeWidgetStrings.minutes ?? ''}
                      placeholder="Min"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('minutes', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-seconds"
                      label={t('Seconds', '초')}
                      value={activeWidgetStrings.seconds ?? ''}
                      placeholder="Sec"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('seconds', val)}
                    />
                  </div>

                  <div className="widget-units-4">
                    <PolarisTextField
                      id="widget-unit-days-short"
                      label={t('Days (short)', '일 (축약)')}
                      value={activeWidgetStrings.daysShort ?? ''}
                      placeholder="d"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('daysShort', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-hours-short"
                      label={t('Hours (short)', '시간 (축약)')}
                      value={activeWidgetStrings.hoursShort ?? ''}
                      placeholder="h"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('hoursShort', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-minutes-short"
                      label={t('Minutes (short)', '분 (축약)')}
                      value={activeWidgetStrings.minutesShort ?? ''}
                      placeholder="m"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('minutesShort', val)}
                    />
                    <PolarisTextField
                      id="widget-unit-seconds-short"
                      label={t('Seconds (short)', '초 (축약)')}
                      value={activeWidgetStrings.secondsShort ?? ''}
                      placeholder="s"
                      maxLength={120}
                      disabled={savingWidgets}
                      onChange={(val) => updateWidgetField('secondsShort', val)}
                    />
                  </div>
                </div>

                <s-divider />

                <div className="table-toolbar-row">
                  <s-button
                    variant="tertiary"
                    disabled={(savingWidgets || !activeLanguageHasOverrides) || undefined}
                    onClick={handleResetActiveLanguage}
                  >
                    {t('Reset language', '이 언어 초기화')}
                  </s-button>
                  <s-button
                    variant="primary"
                    loading={savingWidgets || undefined}
                    disabled={(savingWidgets || !hasUnsavedWidgetChanges) || undefined}
                    onClick={() => {
                      void handleSaveWidgetTranslations();
                    }}
                  >
                    {t('Save storefront translations', '스토어프런트 번역 저장')}
                  </s-button>
                </div>
              </>
            )}
          </div>
        </s-section>
      </div>
    </div>
  );
}
