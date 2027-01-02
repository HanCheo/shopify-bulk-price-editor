import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, useLocale } from '../lib/i18n';
import { autoDiscountToStoreDiscount, runClientMarginAudit } from '../lib/marginAuditEngine';
import { isZeroDecimalCurrency } from '../lib/priceEngine';
import type { WorkspaceSnapshot } from '../lib/storeClient';
import type { ConsoleTab, PriceJob } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { PolarisCheckbox } from './PolarisPrimitives';

interface Props {
  workspace: WorkspaceSnapshot;
  auditRiskCount: number | null;
  busy: boolean;
  onNavigate: (tab: ConsoleTab) => void;
  onRevertJob: (jobId: string) => Promise<void>;
}

type SetupStepId = 'step1' | 'step2' | 'step3';

interface SetupGuideState {
  dismissed: boolean;
  collapsed: boolean;
  overrides: Partial<Record<SetupStepId, boolean>>;
}

const DEFAULT_SETUP_STATE: SetupGuideState = {
  dismissed: false,
  collapsed: false,
  overrides: {},
};

const SALE_BADGE_BLOCK_PATH = '5cfcf53898026c213697b31c2bdcf446/sale-badge';
const COUNTDOWN_TIMER_BLOCK_PATH = '5cfcf53898026c213697b31c2bdcf446/countdown-timer';
const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

function setupStorageKey(shop: string): string {
  const normalized = shop.trim().toLowerCase() || 'demo-sandbox.myshopify.com';
  return `inkbevel_home_setup_v1:${normalized}`;
}

function readSetupState(shop: string): SetupGuideState {
  if (typeof window === 'undefined') return DEFAULT_SETUP_STATE;
  try {
    const raw = window.localStorage.getItem(setupStorageKey(shop));
    if (!raw) return DEFAULT_SETUP_STATE;
    const parsed = JSON.parse(raw) as Partial<SetupGuideState>;
    return {
      dismissed: Boolean(parsed.dismissed),
      collapsed: Boolean(parsed.collapsed),
      overrides:
        parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
    };
  } catch {
    return DEFAULT_SETUP_STATE;
  }
}

function writeSetupState(shop: string, state: SetupGuideState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(setupStorageKey(shop), JSON.stringify(state));
  } catch {
    // Ignore storage quota or iframe restrictions.
  }
}

export function HomeView({
  workspace,
  auditRiskCount,
  busy,
  onNavigate,
  onRevertJob,
}: Props) {
  const { lang, t } = useLocale();
  const [setupState, setSetupState] = useState<SetupGuideState>(() =>
    readSetupState(workspace.shop),
  );
  const [showWidgetPreview, setShowWidgetPreview] = useState(false);
  const [pendingRevertJob, setPendingRevertJob] = useState<PriceJob | null>(null);

  useEffect(() => {
    setSetupState(readSetupState(workspace.shop));
  }, [workspace.shop]);

  function updateSetupState(updater: (prev: SetupGuideState) => SetupGuideState) {
    setSetupState((prev) => {
      const next = updater(prev);
      writeSetupState(workspace.shop, next);
      return next;
    });
  }

  const localAudit = useMemo(() => {
    const isZeroDecimal = isZeroDecimalCurrency(workspace.currencyCode);
    const storeDiscounts = workspace.discounts.map((d) =>
      autoDiscountToStoreDiscount(d, workspace.currencyCode),
    );
    return runClientMarginAudit(
      workspace.variants,
      storeDiscounts,
      { fixedFee: isZeroDecimal ? 0 : 0.3 },
      workspace.currencyCode,
    );
  }, [workspace.variants, workspace.discounts, workspace.currencyCode]);

  const localRiskCount = localAudit.summary.lossCount + localAudit.summary.belowFloorCount;
  const effectiveRiskCount = auditRiskCount ?? localRiskCount;
  const missingCostCount = localAudit.summary.missingCostCount;

  const activeDiscountsCount = workspace.discounts.filter(
    (d) => d.status === 'ACTIVE' || d.status === 'SCHEDULED',
  ).length;
  const activeSalesCount = workspace.schedules.filter(
    (s) => s.status === 'active' || s.status === 'scheduled',
  ).length;
  const activeCampaignsCount = activeDiscountsCount + activeSalesCount;

  const rollbackReadyCount = workspace.jobs.filter((j) => j.status === 'applied').length;
  const recentJobs = workspace.jobs.slice(0, 3);

  const planLabel = workspace.plan.charAt(0).toUpperCase() + workspace.plan.slice(1);
  const monthlyLimit = workspace.limits.monthlyVariantLimit;
  const revertLimit = workspace.limits.maxMonthlyReverts;
  const revertQuotaExhausted =
    revertLimit !== null && workspace.monthlyRevertCount >= revertLimit;

  const normalizedShop = workspace.shop.trim().toLowerCase();
  const isDemoShop =
    workspace.mode !== 'live' ||
    !normalizedShop ||
    normalizedShop === 'demo-sandbox.myshopify.com' ||
    !SHOP_DOMAIN_RE.test(normalizedShop);

  const saleBadgeEditorUrl = !isDemoShop
    ? `https://${normalizedShop}/admin/themes/current/editor?template=product&addAppBlockId=${SALE_BADGE_BLOCK_PATH}&target=mainSection`
    : null;
  const countdownTimerEditorUrl = !isDemoShop
    ? `https://${normalizedShop}/admin/themes/current/editor?template=product&addAppBlockId=${COUNTDOWN_TIMER_BLOCK_PATH}&target=mainSection`
    : null;

  const autoDone: Record<SetupStepId, boolean> = {
    step1:
      workspace.variants.length > 0 && missingCostCount === 0 && effectiveRiskCount === 0,
    step2: workspace.jobs.length > 0 || activeCampaignsCount > 0,
    step3: false,
  };

  const stepDone: Record<SetupStepId, boolean> = {
    step1: setupState.overrides.step1 ?? autoDone.step1,
    step2: setupState.overrides.step2 ?? autoDone.step2,
    step3: setupState.overrides.step3 ?? autoDone.step3,
  };

  const completedCount = (['step1', 'step2', 'step3'] as const).filter(
    (id) => stepDone[id],
  ).length;
  const nextPendingStep: SetupStepId | null = !stepDone.step1
    ? 'step1'
    : !stepDone.step2
      ? 'step2'
      : !stepDone.step3
        ? 'step3'
        : null;

  function toggleStep(stepId: SetupStepId, checked: boolean) {
    updateSetupState((prev) => ({
      ...prev,
      overrides: { ...prev.overrides, [stepId]: checked },
    }));
  }

  const marginKpiToneClass =
    localAudit.summary.lossCount > 0
      ? 'home-kpi-value--critical'
      : effectiveRiskCount > 0
        ? 'home-kpi-value--warning'
        : 'home-kpi-value--success';

  const marginKpiSubtext =
    effectiveRiskCount > 0
      ? localAudit.summary.lossCount > 0
        ? t(
            `${localAudit.summary.lossCount} loss-making · ${localAudit.summary.belowFloorCount} below floor`,
            `적자 ${localAudit.summary.lossCount}건 · 하한 미달 ${localAudit.summary.belowFloorCount}건`,
          )
        : t(
            `${effectiveRiskCount} below target margin`,
            `목표 마진 미달 ${effectiveRiskCount}건`,
          )
      : missingCostCount > 0
        ? t(
            `${missingCostCount} missing unit cost`,
            `원가 미입력 ${missingCostCount}건`,
          )
        : t('All costed variants healthy', '원가 입력 옵션 모두 안전');

  const quickActions: Array<{
    id: ConsoleTab;
    icon: NonNullable<JSX.IntrinsicElements['s-icon']['type']>;
    title: string;
    description: string;
    meta: string;
  }> = [
    {
      id: 'price',
      icon: 'price-list',
      title: t('Bulk Price Editor', '대량 가격 편집'),
      description: t(
        'Update prices, compare-at prices, and margin floors across filtered products.',
        '필터링한 상품의 가격, 비교 가격, 순마진 하한을 한 번에 수정합니다.',
      ),
      meta: t(
        `${workspace.variants.length} variants`,
        `${workspace.variants.length}개 옵션`,
      ),
    },
    {
      id: 'discounts',
      icon: 'discount',
      title: t('Safe Discounts', '안전 할인'),
      description: t(
        'Create discount codes and automatic deals with built-in margin checks.',
        '마진 검증이 포함된 할인 코드와 자동 할인을 만듭니다.',
      ),
      meta: t(
        `${activeDiscountsCount} active`,
        `활성 ${activeDiscountsCount}건`,
      ),
    },
    {
      id: 'flash',
      icon: 'calendar-time',
      title: t('Scheduled Sales', '타임세일 예약'),
      description: t(
        'Schedule timed price drops that automatically restore original prices.',
        '종료 시 원래 가격으로 자동 복원되는 타임세일을 예약합니다.',
      ),
      meta: t(
        `${activeSalesCount} scheduled`,
        `예약 ${activeSalesCount}건`,
      ),
    },
    {
      id: 'audit',
      icon: 'shield-check-mark',
      title: t('Margin Audit', '적자·할인 중첩 진단'),
      description: t(
        'Find loss-making variants and stacked discount risks before checkout.',
        '결제 전 적자 위험 옵션과 할인 중첩 손실을 미리 점검합니다.',
      ),
      meta:
        effectiveRiskCount > 0
          ? t(
              `${effectiveRiskCount} at risk`,
              `위험 ${effectiveRiskCount}건`,
            )
          : t('All healthy', '모두 안전'),
    },
  ];

  const moreTools: Array<{ id: ConsoleTab; label: string }> = [
    { id: 'csv', label: t('CSV Import', 'CSV 가져오기') },
    { id: 'catalog', label: t('Catalog & Inventory', '카탈로그 · 재고') },
    { id: 'markets', label: t('Markets', '마켓 가격') },
    { id: 'drift', label: t('Margin Drift Guard', '상시 마진 감시') },
    { id: 'omnibus', label: t('EU Omnibus', 'EU 30일 최저가') },
    { id: 'tags', label: t('Bulk Tag Editor', '대량 태그 편집') },
    { id: 'settings', label: t('Settings', '설정') },
  ];

  return (
    <s-stack direction="block" gap="large">
      {/* Top Status Strip: 4 clean KPI cards */}
      <div
        className="home-kpi-grid"
        role="region"
        aria-label={t('Store status overview', '스토어 현황 요약')}
      >
        <button
          type="button"
          className="home-kpi-card"
          onClick={() => onNavigate('audit')}
        >
          <span className="home-kpi-top">
            <span className="home-kpi-label">
              {t('Margin-risk variants', '마진 위험 옵션')}
            </span>
            <s-icon type="chevron-right" tone="neutral" size="small" />
          </span>
          <span className={`home-kpi-value tabular ${marginKpiToneClass}`}>
            {effectiveRiskCount}
          </span>
          <span className="home-kpi-meta">{marginKpiSubtext}</span>
        </button>

        <button
          type="button"
          className="home-kpi-card"
          onClick={() =>
            onNavigate(
              activeDiscountsCount === 0 && activeSalesCount > 0 ? 'flash' : 'discounts',
            )
          }
        >
          <span className="home-kpi-top">
            <span className="home-kpi-label">
              {t('Active discounts & sales', '진행 중인 할인 · 세일')}
            </span>
            <s-icon type="chevron-right" tone="neutral" size="small" />
          </span>
          <span className="home-kpi-value tabular">{activeCampaignsCount}</span>
          <span className="home-kpi-meta">
            {t(
              `${activeDiscountsCount} discounts · ${activeSalesCount} scheduled sales`,
              `할인 ${activeDiscountsCount}건 · 예약 세일 ${activeSalesCount}건`,
            )}
          </span>
        </button>

        <button
          type="button"
          className="home-kpi-card"
          onClick={() => onNavigate('history')}
        >
          <span className="home-kpi-top">
            <span className="home-kpi-label">
              {t('Rollback-ready jobs', '복원 가능한 작업')}
            </span>
            <s-icon type="chevron-right" tone="neutral" size="small" />
          </span>
          <span className="home-kpi-value tabular">{rollbackReadyCount}</span>
          <span className="home-kpi-meta">
            {rollbackReadyCount > 0
              ? t(
                  `Snapshots kept ${workspace.limits.snapshotRetentionDays} days`,
                  `스냅샷 ${workspace.limits.snapshotRetentionDays}일 보관`,
                )
              : t(
                  'Every bulk edit saves a restore point',
                  '대량 편집마다 복원 지점이 저장됩니다',
                )}
          </span>
        </button>

        <button
          type="button"
          className="home-kpi-card"
          onClick={() => onNavigate('plans')}
        >
          <span className="home-kpi-top">
            <span className="home-kpi-label">
              {t('Current plan & usage', '현재 플랜 · 사용량')}
            </span>
            <s-icon type="chevron-right" tone="neutral" size="small" />
          </span>
          <span className="home-kpi-value">{planLabel}</span>
          <span className="home-kpi-meta tabular">
            {monthlyLimit !== null
              ? t(
                  `${workspace.monthlyVariantCount} / ${monthlyLimit} monthly edits`,
                  `월 ${workspace.monthlyVariantCount} / ${monthlyLimit}회 수정`,
                )
              : t(
                  `${workspace.monthlyVariantCount} edits this month · Unlimited`,
                  `이번 달 ${workspace.monthlyVariantCount}회 수정 · 무제한`,
                )}
          </span>
        </button>
      </div>

      {/* Collapsible / Dismissible 3-Step Setup Guide */}
      {!setupState.dismissed && (
        <s-section accessibilityLabel={t('Setup guide', '시작 가이드')}>
          <s-stack direction="block" gap="base">
            <div className="home-setup-header">
              <s-stack direction="block" gap="small-100">
                <div className="home-setup-title-row">
                  <s-heading>{t('Setup guide', '시작 가이드')}</s-heading>
                  <s-badge tone={completedCount === 3 ? 'success' : 'info'}>
                    {`${completedCount} / 3`}
                  </s-badge>
                </div>
                <s-paragraph color="subdued">
                  {t(
                    'Follow these three steps to verify margins, apply a safe price update, and enable storefront sale widgets.',
                    '마진을 점검하고 안전하게 가격을 수정한 뒤 스토어프런트 세일 위젯을 켜 보세요.',
                  )}
                </s-paragraph>
              </s-stack>

              <div className="home-setup-controls">
                <s-button
                  variant="tertiary"
                  onClick={() =>
                    updateSetupState((prev) => ({ ...prev, collapsed: !prev.collapsed }))
                  }
                >
                  {setupState.collapsed
                    ? t('Show steps', '단계 펼치기')
                    : t('Hide steps', '단계 접기')}
                </s-button>
                <s-button
                  variant="tertiary"
                  accessibilityLabel={t('Dismiss setup guide', '시작 가이드 숨기기')}
                  onClick={() =>
                    updateSetupState((prev) => ({ ...prev, dismissed: true }))
                  }
                >
                  {t('Dismiss', '닫기')}
                </s-button>
              </div>
            </div>

            <s-progress
              value={completedCount}
              max={3}
              accessibilityLabel={t(
                `Setup guide progress: ${completedCount} of 3 steps complete`,
                `시작 가이드 진행률: 3단계 중 ${completedCount}단계 완료`,
              )}
            />

            {!setupState.collapsed && (
              <div className="home-setup-steps">
                {/* Step 1 */}
                <div className="home-setup-step">
                  <div className="home-setup-check">
                    <PolarisCheckbox
                      id="home-setup-step1"
                      label={t(
                        'Check product costs & margin risks',
                        '상품 원가 및 마진 위험 점검',
                      )}
                      labelHidden
                      checked={stepDone.step1}
                      onChange={(checked) => toggleStep('step1', checked)}
                    />
                  </div>
                  <div className="home-setup-body">
                    <div className="home-setup-step-title-row">
                      <s-text type="strong">
                        {t(
                          'Check product costs & margin risks',
                          '상품 원가 및 마진 위험 점검',
                        )}
                      </s-text>
                      {stepDone.step1 && (
                        <s-badge tone="success">{t('Done', '완료')}</s-badge>
                      )}
                    </div>
                    <s-paragraph color="subdued">
                      {t(
                        'Review variants selling below your target margin or missing unit cost before launching discounts.',
                        '할인을 시작하기 전에 목표 마진 미달 옵션이나 원가가 비어 있는 상품을 확인하세요.',
                      )}
                    </s-paragraph>
                    <div className="home-setup-actions">
                      <s-button
                        variant={nextPendingStep === 'step1' ? 'primary' : 'secondary'}
                        onClick={() => onNavigate('audit')}
                      >
                        {t('Open Margin Audit', '마진 진단 열기')}
                      </s-button>
                    </div>
                  </div>
                </div>

                <s-divider />

                {/* Step 2 */}
                <div className="home-setup-step">
                  <div className="home-setup-check">
                    <PolarisCheckbox
                      id="home-setup-step2"
                      label={t(
                        'Run your first safe price edit or discount',
                        '첫 안전 가격 편집 또는 할인 실행',
                      )}
                      labelHidden
                      checked={stepDone.step2}
                      onChange={(checked) => toggleStep('step2', checked)}
                    />
                  </div>
                  <div className="home-setup-body">
                    <div className="home-setup-step-title-row">
                      <s-text type="strong">
                        {t(
                          'Run your first safe price edit or discount',
                          '첫 안전 가격 편집 또는 할인 실행',
                        )}
                      </s-text>
                      {stepDone.step2 && (
                        <s-badge tone="success">{t('Done', '완료')}</s-badge>
                      )}
                    </div>
                    <s-paragraph color="subdued">
                      {t(
                        'Preview net profit before saving changes. Every edit creates a one-click restore point.',
                        '저장 전에 순수익을 미리 확인하세요. 모든 수정에는 1-클릭 복원 지점이 자동 저장됩니다.',
                      )}
                    </s-paragraph>
                    <div className="home-setup-actions">
                      <s-button
                        variant={nextPendingStep === 'step2' ? 'primary' : 'secondary'}
                        onClick={() => onNavigate('discounts')}
                      >
                        {t('Create Safe Discount', '안전 할인 만들기')}
                      </s-button>
                      <s-button
                        variant="secondary"
                        onClick={() => onNavigate('price')}
                      >
                        {t('Bulk Edit Prices', '대량 가격 편집')}
                      </s-button>
                    </div>
                  </div>
                </div>

                <s-divider />

                {/* Step 3 */}
                <div className="home-setup-step">
                  <div className="home-setup-check">
                    <PolarisCheckbox
                      id="home-setup-step3"
                      label={t(
                        'Turn on Storefront Sale Badge & Countdown Timer',
                        '스토어프런트 세일 배지 및 카운트다운 켜기',
                      )}
                      labelHidden
                      checked={stepDone.step3}
                      onChange={(checked) => toggleStep('step3', checked)}
                    />
                  </div>
                  <div className="home-setup-body">
                    <div className="home-setup-step-title-row">
                      <s-text type="strong">
                        {t(
                          'Turn on Storefront Sale Badge & Countdown Timer',
                          '스토어프런트 세일 배지 및 카운트다운 켜기',
                        )}
                      </s-text>
                      {stepDone.step3 && (
                        <s-badge tone="success">{t('Done', '완료')}</s-badge>
                      )}
                    </div>
                    <s-paragraph color="subdued">
                      {t(
                        'Add the live sale badge and countdown timer to your product pages right inside the Shopify Theme Editor.',
                        'Shopify 테마 편집기에서 상품 페이지에 실시간 세일 배지와 카운트다운 타이머를 바로 추가하세요.',
                      )}
                    </s-paragraph>

                    {!isDemoShop && saleBadgeEditorUrl && countdownTimerEditorUrl ? (
                      <div className="home-setup-actions">
                        <a
                          href={saleBadgeEditorUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`home-external-btn ${
                            nextPendingStep === 'step3'
                              ? 'home-external-btn--primary'
                              : 'home-external-btn--secondary'
                          }`}
                        >
                          <span>
                            {t(
                              'Add Sale Badge in Theme Editor',
                              '테마 편집기에서 세일 배지 추가',
                            )}
                          </span>
                          <s-icon type="external" size="small" />
                        </a>
                        <a
                          href={countdownTimerEditorUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="home-external-btn home-external-btn--secondary"
                        >
                          <span>
                            {t('Add Countdown Timer', '카운트다운 타이머 추가')}
                          </span>
                          <s-icon type="external" size="small" />
                        </a>
                      </div>
                    ) : (
                      <s-stack direction="block" gap="small-200">
                        <div className="home-sandbox-note">
                          <s-text color="subdued">
                            {t(
                              'Sandbox preview mode: Theme Editor links open your live Shopify theme after installation.',
                              '샌드박스 미리보기 모드: 테마 편집기 바로가기는 실제 Shopify 스토어 설치 후 바로 열립니다.',
                            )}
                          </s-text>
                        </div>
                        <div className="home-setup-actions">
                          <s-button
                            variant={nextPendingStep === 'step3' ? 'primary' : 'secondary'}
                            onClick={() => setShowWidgetPreview((v) => !v)}
                          >
                            {showWidgetPreview
                              ? t('Hide storefront preview', '스토어프런트 미리보기 닫기')
                              : t('Preview storefront widgets', '스토어프런트 위젯 미리보기')}
                          </s-button>
                        </div>
                        {showWidgetPreview && (
                          <div className="home-widget-preview">
                            <div className="home-widget-preview-row">
                              <span className="home-widget-badge">
                                {t('Save 20%', '20% 할인')}
                              </span>
                              <span className="home-widget-timer tabular">
                                {t(
                                  'Flash sale ends in 04h 18m 32s',
                                  '타임세일 종료까지 04시간 18분 32초',
                                )}
                              </span>
                            </div>
                            <s-text color="subdued">
                              {t(
                                'Automatically shown on discounted products when added to your theme product template.',
                                '테마 상품 템플릿에 추가하면 할인 중인 상품에 자동으로 표시됩니다.',
                              )}
                            </s-text>
                          </div>
                        )}
                      </s-stack>
                    )}
                  </div>
                </div>
              </div>
            )}
          </s-stack>
        </s-section>
      )}

      {/* Quick Actions Grid (4 calm cards) + secondary tool links */}
      <s-section heading={t('Quick actions', '빠른 작업')}>
        <s-stack direction="block" gap="base">
          <div className="home-actions-grid">
            {quickActions.map((action) => (
              <button
                key={action.id}
                type="button"
                className="home-action-card"
                onClick={() => onNavigate(action.id)}
              >
                <div className="home-action-head">
                  <span className="home-action-title-group">
                    <s-icon type={action.icon} tone="neutral" size="small" />
                    <span className="home-action-title">{action.title}</span>
                  </span>
                  <span className="home-action-meta tabular">{action.meta}</span>
                </div>
                <span className="home-action-desc">{action.description}</span>
              </button>
            ))}
          </div>

          <s-divider />

          <div className="home-more-tools">
            <span className="home-more-label">{t('More tools', '추가 도구')}</span>
            <div className="home-more-links">
              {moreTools.map((tool) => (
                <s-button
                  key={tool.id}
                  variant="tertiary"
                  onClick={() => onNavigate(tool.id)}
                >
                  {tool.label}
                </s-button>
              ))}
            </div>
          </div>
        </s-stack>
      </s-section>

      {/* Recent Activity (latest 3 jobs) */}
      <s-section accessibilityLabel={t('Recent activity', '최근 작업')}>
        <s-stack direction="block" gap="base">
          <div className="home-section-head">
            <s-heading>{t('Recent activity', '최근 작업')}</s-heading>
            {workspace.jobs.length > 0 && (
              <s-button variant="tertiary" onClick={() => onNavigate('history')}>
                {t('View history', '전체 이력 보기')}
              </s-button>
            )}
          </div>

          {recentJobs.length === 0 ? (
            <div className="home-empty-state">
              <s-paragraph color="subdued">
                {t(
                  'No bulk edits yet. Every price, discount, or catalog change is logged here with a one-click restore point.',
                  '아직 대량 편집 기록이 없습니다. 가격·할인·카탈로그를 수정하면 1-클릭 복원 지점과 함께 여기에 기록됩니다.',
                )}
              </s-paragraph>
              <div>
                <s-button variant="secondary" onClick={() => onNavigate('price')}>
                  {t('Bulk Edit Prices', '대량 가격 편집')}
                </s-button>
              </div>
            </div>
          ) : (
            <div className="home-activity-list">
              {recentJobs.map((job, index) => (
                <div key={job.id}>
                  {index > 0 && <s-divider />}
                  <div className="home-activity-row">
                    <div className="home-activity-main">
                      <div className="home-activity-title-row">
                        <s-text type="strong">{job.title}</s-text>
                        <s-badge
                          tone={job.status === 'applied' ? 'success' : 'neutral'}
                        >
                          {job.status === 'applied'
                            ? t('Applied', '적용됨')
                            : t('Reverted', '복원됨')}
                        </s-badge>
                      </div>
                      <span className="home-activity-meta tabular">
                        {formatDateTime(job.createdAt, lang)} ·{' '}
                        {t(
                          `${job.affectedCount} variants`,
                          `${job.affectedCount}개 옵션`,
                        )}
                      </span>
                    </div>

                    <div className="home-activity-actions">
                      {job.status === 'applied' && job.hasSnapshot ? (
                        revertQuotaExhausted ? (
                          <s-button
                            variant="secondary"
                            onClick={() => onNavigate('plans')}
                          >
                            {t('View Plans', '플랜 보기')}
                          </s-button>
                        ) : (
                          <s-button
                            variant="secondary"
                            tone="critical"
                            disabled={busy || undefined}
                            onClick={() => setPendingRevertJob(job)}
                          >
                            {t('Revert', '복원')}
                          </s-button>
                        )
                      ) : (
                        <s-button
                          variant="tertiary"
                          onClick={() => onNavigate('history')}
                        >
                          {t('View history', '전체 이력 보기')}
                        </s-button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </s-stack>
      </s-section>

      {setupState.dismissed && (
        <div className="home-restore-guide">
          <s-button
            variant="tertiary"
            onClick={() =>
              updateSetupState((prev) => ({
                ...prev,
                dismissed: false,
                collapsed: false,
              }))
            }
          >
            {t('Show setup guide', '시작 가이드 다시 보기')}
          </s-button>
        </div>
      )}

      <ConfirmModal
        id="home-revert-confirm-modal"
        open={Boolean(pendingRevertJob)}
        title={t('Restore previous values?', '이전 값으로 복원할까요?')}
        summaryLines={
          pendingRevertJob
            ? [
                t(
                  `Job: ${pendingRevertJob.title}`,
                  `작업: ${pendingRevertJob.title}`,
                ),
                t(
                  `${pendingRevertJob.affectedCount} variants will be restored to their saved snapshot.`,
                  `${pendingRevertJob.affectedCount}개 옵션이 저장된 스냅샷으로 복원됩니다.`,
                ),
              ]
            : []
        }
        confirmLabel={t('Revert', '복원')}
        destructive
        loading={busy}
        onCancel={() => setPendingRevertJob(null)}
        onConfirm={async () => {
          if (!pendingRevertJob) return;
          const targetId = pendingRevertJob.id;
          setPendingRevertJob(null);
          await onRevertJob(targetId);
        }}
      />
    </s-stack>
  );
}
