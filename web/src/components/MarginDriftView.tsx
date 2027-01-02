import { useEffect, useState } from 'react';
import { formatDateTime, useLocale } from '../lib/i18n';
import { validateClientWebhookUrl } from '../lib/marginTools';
import { formatMoney, isZeroDecimalCurrency } from '../lib/priceEngine';
import type {
  MarginDriftCadenceHours,
  MarginDriftConfig,
  MarginDriftStatus,
  MarginDriftWebhookStatus,
  PlanKey,
} from '../types';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisSelect,
  PolarisTextField,
} from './PolarisPrimitives';

interface Props {
  status: MarginDriftStatus;
  currencyCode: string;
  plan: PlanKey;
  mode: 'live' | 'sandbox';
  busy: boolean;
  onSaveConfig: (patch: Partial<MarginDriftConfig>) => Promise<void>;
  onRunNow: () => Promise<void>;
  onAcknowledge: (alertId: string) => Promise<void>;
  onOpenPlans: () => void;
}

function webhookStatusBadge(
  status: MarginDriftWebhookStatus,
  t: (en: string, ko: string) => string,
): { tone: 'neutral' | 'success' | 'critical' | 'warning'; label: string } {
  switch (status) {
    case 'sent':
      return { tone: 'success', label: t('Webhook sent', '웹훅 전송됨') };
    case 'failed':
      return { tone: 'critical', label: t('Webhook failed', '웹훅 실패') };
    case 'blocked':
      return { tone: 'warning', label: t('Webhook blocked (unsafe URL)', '웹훅 차단 (안전하지 않은 URL)') };
    default:
      return { tone: 'neutral', label: t('No webhook', '웹훅 미설정') };
  }
}

export function MarginDriftView({
  status,
  currencyCode,
  plan,
  mode,
  busy,
  onSaveConfig,
  onRunNow,
  onAcknowledge,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const isLiveFreePlan = mode === 'live' && plan === 'free';
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';
  const [enabled, setEnabled] = useState(status.config.enabled);
  const [minMarginPct, setMinMarginPct] = useState(String(status.config.minMarginPct));
  const [feePct, setFeePct] = useState(String(status.config.feePct));
  const [fixedFee, setFixedFee] = useState(String(status.config.fixedFee));
  const [shippingCost, setShippingCost] = useState(String(status.config.shippingCost));
  const [cadenceHours, setCadenceHours] = useState<MarginDriftCadenceHours>(
    status.config.cadenceHours,
  );
  const [webhookUrl, setWebhookUrl] = useState(status.config.webhookUrl ?? '');

  useEffect(() => {
    setEnabled(status.config.enabled);
    setMinMarginPct(String(status.config.minMarginPct));
    setFeePct(String(status.config.feePct));
    setFixedFee(String(status.config.fixedFee));
    setShippingCost(String(status.config.shippingCost));
    setCadenceHours(status.config.cadenceHours);
    setWebhookUrl(status.config.webhookUrl ?? '');
  }, [status.config]);

  const webhookError = webhookUrl.trim() ? validateClientWebhookUrl(webhookUrl) : null;
  const parsedMinMargin = Number(minMarginPct);
  const parsedFeePct = Number(feePct);
  const parsedFixedFee = Number(fixedFee);
  const parsedShipping = Number(shippingCost);
  const hasInvalidNumber =
    !Number.isFinite(parsedMinMargin) ||
    parsedMinMargin < 0 ||
    parsedMinMargin >= 95 ||
    !Number.isFinite(parsedFeePct) ||
    parsedFeePct < 0 ||
    parsedFeePct >= 50 ||
    !Number.isFinite(parsedFixedFee) ||
    parsedFixedFee < 0 ||
    !Number.isFinite(parsedShipping) ||
    parsedShipping < 0;

  const saveBlockedByPlan = isLiveFreePlan && !(status.config.enabled && !enabled);

  async function handleSave() {
    if (webhookError || hasInvalidNumber || saveBlockedByPlan) return;
    await onSaveConfig({
      enabled,
      minMarginPct: parsedMinMargin,
      feePct: parsedFeePct,
      fixedFee: parsedFixedFee,
      shippingCost: parsedShipping,
      cadenceHours,
      webhookUrl: webhookUrl.trim() || null,
    });
  }

  return (
    <s-stack direction="block" gap="base">
      <s-section accessibilityLabel={t('Margin drift monitor summary', '상시 마진 감시 요약')}>
        <div className="entity-row-head">
          <s-stack direction="block" gap="small-100">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-heading>{t('Always-On Margin Drift Guard', '상시 마진 감시 가드')}</s-heading>
              <s-badge tone={status.summary.enabled ? 'success' : 'neutral'}>
                {status.summary.enabled ? t('Enabled', '감시 중') : t('Paused', '일시 중지')}
              </s-badge>
              <s-badge tone={status.summary.openAlerts > 0 ? 'critical' : 'success'}>
                {t(
                  `${status.summary.openAlerts} open alerts`,
                  `미확인 알림 ${status.summary.openAlerts}건`,
                )}
              </s-badge>
            </s-stack>
            <s-paragraph color="subdued">
              {t(
                `Scans every ${status.summary.cadenceHours}h via scheduled monitor · Last check: ${status.summary.lastCheckedAt ? formatDateTime(status.summary.lastCheckedAt, lang) : 'Never'}`,
                `매 ${status.summary.cadenceHours}시간 자동 스캔 · 마지막 점검: ${status.summary.lastCheckedAt ? formatDateTime(status.summary.lastCheckedAt, lang) : '미실행'}`,
              )}
            </s-paragraph>
          </s-stack>

          <s-button
            variant="primary"
            icon="refresh"
            loading={busy || undefined}
            disabled={(busy || isLiveFreePlan) || undefined}
            onClick={() => {
              void onRunNow();
            }}
          >
            {t('Run Check Now', '지금 점검 실행')}
          </s-button>
        </div>
      </s-section>

      {isLiveFreePlan && (
        <PolarisBanner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Always-on Margin Drift Guard requires a paid plan (Growth, Pro, or Scale). Upgrade to run checks or save monitoring settings.',
              '상시 마진 감시 가드는 유료 플랜(Growth·Pro·Scale)에서 이용할 수 있습니다. 점검 실행과 감시 설정 저장을 위해 플랜을 업그레이드하세요.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {mode === 'sandbox' && (
        <PolarisBanner tone="info">
          <s-paragraph>
            {t(
              'Sandbox mode evaluates your live demo catalog instantly and simulates HTTPS webhook delivery without external network calls.',
              '샌드박스 모드에서는 데모 카탈로그를 즉시 스캔하며 외부 네트워크 호출 없이 HTTPS 웹훅 전송을 시뮬레이션합니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      <div className="ink-split">
        <div className="ink-split-panel">
          <s-section accessibilityLabel={t('Margin drift monitor settings', '상시 마진 감시 설정')}>
            <div className="form-stack">
              <s-heading>{t('Monitor Settings', '감시 설정')}</s-heading>

              <PolarisCheckbox
                id="drift-enabled"
                label={t('Enable scheduled margin drift scans', '정기 마진 이탈 감시 활성화')}
                checked={enabled}
                onChange={setEnabled}
              />

              <PolarisSelect
                id="drift-cadence"
                label={t('Scan cadence', '점검 주기')}
                value={String(cadenceHours)}
                options={[
                  { value: '6', label: t('Every 6 hours', '6시간마다') },
                  { value: '12', label: t('Every 12 hours', '12시간마다') },
                  { value: '24', label: t('Every 24 hours', '24시간마다') },
                ]}
                onChange={(val) => setCadenceHours(Number(val) as MarginDriftCadenceHours)}
              />

              <div className="form-grid-2">
                <PolarisNumberField
                  id="drift-min-margin"
                  label={t('Floor net margin (%)', '최소 순마진 (%)')}
                  min={0}
                  max={94.9}
                  step={0.5}
                  value={minMarginPct}
                  onChange={setMinMarginPct}
                />
                <PolarisNumberField
                  id="drift-fee-pct"
                  label={t('Payment fee (%)', '결제 수수료 (%)')}
                  min={0}
                  max={49.9}
                  step={0.1}
                  value={feePct}
                  onChange={setFeePct}
                />
              </div>

              <div className="form-grid-2">
                <PolarisNumberField
                  id="drift-fixed-fee"
                  label={t(`Fixed fee (${currencyCode})`, `고정 수수료 (${currencyCode})`)}
                  min={0}
                  step={amountStep}
                  placeholder={amountPlaceholder}
                  value={fixedFee}
                  onChange={setFixedFee}
                />
                <PolarisNumberField
                  id="drift-shipping"
                  label={t(`Shipping cost (${currencyCode})`, `배송비 (${currencyCode})`)}
                  min={0}
                  step={amountStep}
                  placeholder={amountPlaceholder}
                  value={shippingCost}
                  onChange={setShippingCost}
                />
              </div>

              <PolarisTextField
                id="drift-webhook-url"
                label={t('HTTPS Alert Webhook URL (optional)', 'HTTPS 알림 웹훅 URL (선택)')}
                placeholder="https://hooks.example.com/margin-alerts"
                value={webhookUrl}
                onChange={setWebhookUrl}
                error={webhookError ?? undefined}
                details={t(
                  'HTTPS only. Public domains only; private IPs, localhost, embedded credentials, and redirects are blocked.',
                  'HTTPS만 허용됩니다. 사설 IP, localhost, URL 인증정보, 리다이렉트는 보안상 차단됩니다.',
                )}
              />

              <s-button
                variant="primary"
                inlineSize="fill"
                loading={busy || undefined}
                disabled={(busy || saveBlockedByPlan || Boolean(webhookError) || hasInvalidNumber) || undefined}
                onClick={() => {
                  void handleSave();
                }}
              >
                {t('Save Monitor Settings', '감시 설정 저장')}
              </s-button>
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-section accessibilityLabel={t('Margin drift alert history', '마진 이탈 알림 이력')}>
            <s-stack direction="block" gap="base">
              <div className="table-toolbar-row">
                <s-heading>{t('Alert History', '알림 이력')}</s-heading>
                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                  {t(
                    `${status.alerts.length} recorded alert(s)`,
                    `기록된 알림 ${status.alerts.length}건`,
                  )}
                </s-text>
              </div>

              {status.alerts.length === 0 ? (
                <s-box padding="large">
                  <s-stack direction="block" gap="small-200" alignItems="center">
                    <s-icon type="check-circle" tone="success" />
                    <s-heading>
                      {t('No margin drift alerts detected', '감지된 마진 이탈 알림이 없습니다')}
                    </s-heading>
                    <s-paragraph color="subdued">
                      {t(
                        'All priced SKUs with unit cost meet your floor margin threshold, or click "Run Check Now" to scan immediately.',
                        '원가가 입력된 모든 SKU가 최소 마진 기준을 충족하거나 아직 점검 전입니다. "지금 점검 실행"으로 즉시 확인할 수 있습니다.',
                      )}
                    </s-paragraph>
                  </s-stack>
                </s-box>
              ) : (
                <div className="entity-list">
                  {status.alerts.map((alert) => {
                    const wh = webhookStatusBadge(alert.webhookStatus, t);
                    return (
                      <div key={alert.id} className="entity-row">
                        <div className="entity-row-head">
                          <s-stack direction="block" gap="small-100">
                            <s-stack direction="inline" gap="small-200" alignItems="center">
                              <s-text type="strong" fontVariantNumeric="tabular-nums">
                                {formatDateTime(alert.checkedAt, lang)}
                              </s-text>
                              {alert.lossCount > 0 && (
                                <s-badge tone="critical">
                                  {t(`${alert.lossCount} loss SKUs`, `적자 SKU ${alert.lossCount}개`)}
                                </s-badge>
                              )}
                              <s-badge tone="warning">
                                {t(
                                  `${alert.belowFloorCount} below floor`,
                                  `기준 미달 ${alert.belowFloorCount}개`,
                                )}
                              </s-badge>
                              <s-badge tone={wh.tone}>{wh.label}</s-badge>
                              {alert.acknowledged && (
                                <s-badge tone="success">{t('Acknowledged', '확인 완료')}</s-badge>
                              )}
                            </s-stack>
                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {t(
                                `Worst unit loss: ${alert.worstUnitLoss > 0 ? `-${formatMoney(alert.worstUnitLoss, currencyCode)}` : formatMoney(0, currencyCode)} · Missing COGS: ${alert.missingCostCount}`,
                                `최대 단위 손실: ${alert.worstUnitLoss > 0 ? `-${formatMoney(alert.worstUnitLoss, currencyCode)}` : formatMoney(0, currencyCode)} · 원가 미입력: ${alert.missingCostCount}개`,
                              )}
                            </s-text>
                          </s-stack>

                          {!alert.acknowledged && (
                            <s-button
                              variant="secondary"
                              disabled={busy || undefined}
                              onClick={() => {
                                void onAcknowledge(alert.id);
                              }}
                            >
                              {t('Acknowledge', '확인 처리')}
                            </s-button>
                          )}
                        </div>

                        {alert.topRisks.length > 0 && (
                          <s-table variant="auto">
                            <s-table-header-row>
                              <s-table-header listSlot="primary">
                                {t('Risky SKU', '위험 SKU')}
                              </s-table-header>
                              <s-table-header format="currency">
                                {t('Current Price', '현재가')}
                              </s-table-header>
                              <s-table-header format="currency">
                                {t('Net Profit', '순이익')}
                              </s-table-header>
                              <s-table-header format="numeric">
                                {t('Net Margin', '순마진')}
                              </s-table-header>
                            </s-table-header-row>
                            <s-table-body>
                              {alert.topRisks.map((risk) => (
                                <s-table-row key={`${alert.id}-${risk.variantId}`}>
                                  <s-table-cell>
                                    <s-text type="strong">{risk.title}</s-text>
                                  </s-table-cell>
                                  <s-table-cell>
                                    <s-text fontVariantNumeric="tabular-nums">
                                      {formatMoney(risk.price, currencyCode)}
                                    </s-text>
                                  </s-table-cell>
                                  <s-table-cell>
                                    <s-text
                                      tone={risk.netProfit < 0 ? 'critical' : 'neutral'}
                                      fontVariantNumeric="tabular-nums"
                                    >
                                      {risk.netProfit < 0
                                        ? `-${formatMoney(Math.abs(risk.netProfit), currencyCode)}`
                                        : formatMoney(risk.netProfit, currencyCode)}
                                    </s-text>
                                  </s-table-cell>
                                  <s-table-cell>
                                    <s-badge tone={risk.netMarginPct < 0 ? 'critical' : 'warning'}>
                                      {risk.netMarginPct.toFixed(1)}%
                                    </s-badge>
                                  </s-table-cell>
                                </s-table-row>
                              ))}
                            </s-table-body>
                          </s-table>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </s-stack>
          </s-section>
        </div>
      </div>
    </s-stack>
  );
}
