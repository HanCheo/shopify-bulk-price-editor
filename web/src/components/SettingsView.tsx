import { useMemo, useState } from 'react';
import {
  detectAutoLocale,
  formatDateTime,
  hasUrlLocaleOverride,
  LOCALE_NATIVE_LABELS,
  SUPPORTED_LOCALES,
  useLocale,
  type LocalePreference,
} from '../lib/i18n';
import { formatMoney, summarizePriceRule } from '../lib/priceEngine';
import { isEmbeddedShopify, isSettingsBackendEnabled, saveShopSettings } from '../lib/storeClient';
import type { PlanKey, PlanLimits, PriceRule } from '../types';
import { PolarisBanner, PolarisSelect } from './PolarisPrimitives';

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
    [lang],
  );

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
    } catch (err) {
      const msg = (err as Error).message;
      setSaveBanner({
        kind: 'error',
        text: msg
          ? t(
              `Unable to save language preference: ${msg}`,
              `언어 설정을 저장할 수 없습니다: ${msg}`,
            )
          : t('Unable to save language preference.', '언어 설정을 저장할 수 없습니다.'),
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
    </div>
  );
}
