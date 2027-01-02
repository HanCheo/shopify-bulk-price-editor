import { useState } from 'react';
import { useLocale } from '../lib/i18n';
import { isEmbeddedShopify, subscribeToPlan } from '../lib/storeClient';
import type { BillingInterval, BillingTier, PlanKey } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { PolarisBanner } from './PolarisPrimitives';

interface Props {
  mode: 'live' | 'sandbox';
  currentPlan?: PlanKey;
  activeInterval?: BillingInterval | null;
  onSelectSandboxPlan?: (plan: PlanKey, interval?: BillingInterval) => void;
  onCancelSubscription?: () => Promise<void>;
}

const TIER_RANK: Record<PlanKey, number> = {
  free: 0,
  growth: 1,
  pro: 2,
  scale: 3,
};

interface TierSpec {
  key: 'free' | BillingTier;
  name: string;
  monthlyPrice: string;
  annualMonthlyEq: string;
  annualBillingNote: [string, string] | null;
  limitSummary: [string, string];
  recommended: boolean;
  features: Array<[string, string]>;
}

const TIERS: TierSpec[] = [
  {
    key: 'free',
    name: 'Inkbevel Bulk Editor Free',
    monthlyPrice: '$0',
    annualMonthlyEq: '$0',
    annualBillingNote: null,
    limitSummary: [
      'Up to 50 variants/job · 3 monthly edits',
      '작업당 최대 50개 옵션 · 월 3회 수정',
    ],
    recommended: false,
    features: [
      [
        'Unlimited live price, net-margin preview & margin audit scan',
        '실시간 가격·순마진 미리보기 · 마진 감사 스캔 무제한',
      ],
      [
        'Up to 50 variants/job · 3 monthly edits (price, CSV, catalog, inventory, tags)',
        '작업당 최대 50개 옵션 · 월 3회 수정 (가격·CSV·카탈로그·재고·태그)',
      ],
      [
        '1 active discount code with real-time margin safety check',
        '기본 할인 코드 1개 + 실시간 마진 안전 점검',
      ],
      [
        'Storefront sale badges & countdown timers (22 languages + custom text)',
        '스토어프론트 세일 배지·카운트다운 위젯 (22개 언어 + 커스텀 문구)',
      ],
      [
        '1 rollback/mo · 1 snapshot (7-day retention) · 22 admin languages',
        '월 1회 복원 · 스냅샷 1개 (7일 보관) · 관리 화면 22개 언어',
      ],
      [
        'Scheduled flash sales & automatic discounts: Paid plans',
        '예약 타임세일·자동 할인·Buy X Get Y: 유료 플랜 전용',
      ],
    ],
  },
  {
    key: 'growth',
    name: 'Inkbevel Bulk Editor Growth',
    monthlyPrice: '$9.99',
    annualMonthlyEq: '$7.00',
    annualBillingNote: ['Billed $84/yr · Save 30%', '연 $84 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 2,000 variants/job · Unlimited monthly edits',
      '작업당 최대 2,000개 옵션 · 월 수정 무제한',
    ],
    recommended: false,
    features: [
      [
        'Up to 2,000 variants/job · Unlimited monthly edits (price, CSV, catalog, inventory)',
        '작업당 최대 2,000개 옵션 · 월 수정 무제한 (가격·CSV·카탈로그·재고)',
      ],
      ['Up to 10 scheduled flash sales with automatic revert', '자동 복원 타임세일 최대 10개'],
      [
        'Up to 10 automatic discounts, Buy X Get Y & discount codes',
        '자동 할인·Buy X Get Y·할인 코드 최대 10개',
      ],
      [
        '1-click safe floor pricing & automatic margin drift alerts',
        '마진 감사 1클릭 안전가 적용 · 마진 이탈 자동 알림',
      ],
      [
        'EU 30-day lowest-price storefront badge sync & saved rule presets',
        'EU 30일 최저가 스토어프론트 배지 동기화 · 규칙 프리셋 저장',
      ],
      [
        '10 snapshots · 30-day retention · Unlimited rollbacks · Sale widgets (22 languages)',
        '스냅샷 10개 · 30일 보관 · 무제한 복원 · 세일 위젯 (22개 언어)',
      ],
    ],
  },
  {
    key: 'pro',
    name: 'Inkbevel Bulk Editor Pro',
    monthlyPrice: '$19.99',
    annualMonthlyEq: '$14.00',
    annualBillingNote: ['Billed $168/yr · Save 30%', '연 $168 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 5,000 variants/job · Unlimited monthly edits',
      '작업당 최대 5,000개 옵션 · 월 수정 무제한',
    ],
    recommended: true,
    features: [
      ['Up to 5,000 variants/job · Unlimited monthly edits', '작업당 최대 5,000개 옵션 · 월 수정 무제한'],
      ['Up to 20 scheduled flash sales with automatic revert', '자동 복원 타임세일 최대 20개'],
      [
        'Up to 20 automatic discounts, Buy X Get Y & discount codes',
        '자동 할인·Buy X Get Y·할인 코드 최대 20개',
      ],
      ['Weekly recurring schedules & automatic new-product sync', '매주 반복 예약 · 신규 상품 자동 반영'],
      [
        '1-click safe floor pricing, margin drift alerts & EU 30-day badge sync',
        '1클릭 안전가 적용 · 마진 이탈 알림 · EU 30일 최저가 배지 동기화',
      ],
      [
        '15 snapshots · 60-day retention · Unlimited rollbacks · Sale widgets (22 languages)',
        '스냅샷 15개 · 60일 보관 · 무제한 복원 · 세일 위젯 (22개 언어)',
      ],
    ],
  },
  {
    key: 'scale',
    name: 'Inkbevel Bulk Editor Scale',
    monthlyPrice: '$39.99',
    annualMonthlyEq: '$28.00',
    annualBillingNote: ['Billed $336/yr · Save 30%', '연 $336 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 15,000 variants/job · Unlimited monthly edits',
      '작업당 최대 15,000개 옵션 · 월 수정 무제한',
    ],
    recommended: false,
    features: [
      ['Up to 15,000 variants/job · Unlimited monthly edits', '작업당 최대 15,000개 옵션 · 월 수정 무제한'],
      [
        'Up to 50 flash sales · Unlimited automatic discounts & Buy X Get Y',
        '타임세일 최대 50개 · 자동 할인·Buy X Get Y 무제한',
      ],
      [
        'Shopify Markets multi-currency price editor & FX margin lock',
        'Shopify Markets 다중 통화 가격 편집 · 환율 마진 락',
      ],
      ['Bulk unit cost & net-margin editor', '원가·순마진 일괄 편집'],
      [
        'Weekly recurring schedules, new-product sync, drift alerts & EU 30-day badge sync',
        '매주 반복 예약 · 신규 상품 자동 반영 · 마진 이탈 알림 · EU 30일 배지 동기화',
      ],
      [
        '25 snapshots · 90-day retention · Unlimited rollbacks · Sale widgets (22 languages)',
        '스냅샷 25개 · 90일 보관 · 무제한 복원 · 세일 위젯 (22개 언어)',
      ],
    ],
  },
];

export function PlansDeployView({
  mode,
  currentPlan,
  activeInterval = null,
  onSelectSandboxPlan,
  onCancelSubscription,
}: Props) {
  const { t } = useLocale();
  const [interval, setInterval] = useState<BillingInterval>(() => activeInterval ?? 'ANNUAL');
  const [upgradingTier, setUpgradingTier] = useState<BillingTier | null>(null);
  const [downgradeModalOpen, setDowngradeModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [downgradeError, setDowngradeError] = useState<string | null>(null);
  const [billingStatus, setBillingStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const canUpgrade = mode === 'live' || isEmbeddedShopify();
  const resolvedCurrentPlan: PlanKey = currentPlan ?? 'free';
  const currentRank = TIER_RANK[resolvedCurrentPlan];
  const isBusy = upgradingTier !== null || cancelling;

  async function handleSubscribe(tier: BillingTier) {
    setUpgradingTier(tier);
    setBillingStatus(null);
    try {
      const { confirmationUrl } = await subscribeToPlan(tier, interval);
      setBillingStatus({
        kind: 'ok',
        text: t(
          'Opening Shopify billing approval in your store admin…',
          'Shopify 관리자 결제 승인 화면으로 이동하는 중…',
        ),
      });
      window.open(confirmationUrl, '_top');
    } catch (err) {
      setBillingStatus({
        kind: 'error',
        text: t(
          `Unable to start Shopify billing: ${(err as Error).message}`,
          `Shopify 결제를 시작할 수 없습니다: ${(err as Error).message}`,
        ),
      });
      setUpgradingTier(null);
    }
  }

  async function handleConfirmDowngradeToFree() {
    if (!onCancelSubscription) return;
    setCancelling(true);
    setDowngradeError(null);
    try {
      await onCancelSubscription();
      setDowngradeModalOpen(false);
      setBillingStatus({
        kind: 'ok',
        text: t(
          'Your paid subscription has been cancelled. You are now on Inkbevel Bulk Editor Free.',
          '유료 구독이 취소되었습니다. 이제 Inkbevel Bulk Editor Free 플랜을 사용 중입니다.',
        ),
      });
    } catch (err) {
      setDowngradeError(
        t(
          `Unable to cancel subscription: ${(err as Error).message}`,
          `구독을 취소할 수 없습니다: ${(err as Error).message}`,
        ),
      );
    } finally {
      setCancelling(false);
    }
  }

  return (
    <s-stack direction="block" gap="base">
      <s-section accessibilityLabel={t('Subscription plans and billing', '요금제 및 결제')}>
        <s-stack direction="block" gap="base">
          <div className="table-toolbar-row">
            <s-stack direction="block" gap="small-200">
              <s-heading>
                {t(
                  'All-in-One Shopify Operations Suite + Margin Floor Guardrail',
                  '올인원 Shopify 가격 운영 콘솔 + 마진 하한 가드레일',
                )}
              </s-heading>
              <s-paragraph color="subdued">
                {t(
                  'Bulk price editing, scheduled flash sales, 1-click rollback snapshots, and bulk tag updates in one embedded console',
                  '대량 가격 수정, 타임세일 예약, 1-클릭 복원 스냅샷, 대량 태그 편집을 하나의 관리자 화면에서 처리합니다',
                )}
              </s-paragraph>
            </s-stack>

            <s-stack direction="inline" gap="small" alignItems="center">
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-press-button
                  variant="secondary"
                  pressed={interval === 'EVERY_30_DAYS' || undefined}
                  onClick={() => setInterval('EVERY_30_DAYS')}
                >
                  {t('Monthly', '월간')}
                </s-press-button>
                <s-press-button
                  variant="secondary"
                  pressed={interval === 'ANNUAL' || undefined}
                  onClick={() => setInterval('ANNUAL')}
                >
                  {t('Annual (Save 30%)', '연간 (30% 할인)')}
                </s-press-button>
              </s-stack>

              <s-badge tone="success" icon="shield-check-mark">
                {t('Shopify Managed Billing', 'Shopify 공식 결제')}
              </s-badge>
            </s-stack>
          </div>

          {!canUpgrade && (
            <>
              <s-divider />
              <s-paragraph color="subdued">
                {t(
                  'Interactive sandbox mode: start on the forever-free tier in your Shopify store and upgrade anytime via Shopify Billing.',
                  '샌드박스 모드입니다. Shopify 스토어에 설치하면 무료 플랜으로 바로 시작하고 필요할 때 Shopify 결제로 업그레이드할 수 있습니다.',
                )}
              </s-paragraph>
            </>
          )}
        </s-stack>
      </s-section>

      {billingStatus && (
        <PolarisBanner
          tone={billingStatus.kind === 'error' ? 'critical' : 'success'}
          onDismiss={() => setBillingStatus(null)}
        >
          <s-paragraph>{billingStatus.text}</s-paragraph>
        </PolarisBanner>
      )}

      <div className="plans-tier-grid">
        {TIERS.map((tier) => {
          const isAnnual = interval === 'ANNUAL';
          const isSameTier = resolvedCurrentPlan === tier.key;
          const isExactCurrent =
            tier.key === 'free'
              ? isSameTier
              : isSameTier && activeInterval === interval;
          const tierRank = TIER_RANK[tier.key];
          const displayPrice = isAnnual ? tier.annualMonthlyEq : tier.monthlyPrice;
          const displayPeriod = t('/mo', '/월');
          const shortName = tier.name.replace('Inkbevel Bulk Editor ', '');
          const sandboxInteractive = !canUpgrade && Boolean(onSelectSandboxPlan);
          const isPrimaryCta =
            tier.recommended && !isSameTier && tierRank > currentRank;
          const currentBadgeLabel =
            tier.key !== 'free' && activeInterval === 'ANNUAL'
              ? t('Current · Annual', '현재 · 연간')
              : tier.key !== 'free' && activeInterval === 'EVERY_30_DAYS'
                ? t('Current · Monthly', '현재 · 월간')
                : t('Current', '현재 플랜');

          let paidActionLabel = t(`Upgrade to ${shortName}`, `${shortName} 플랜으로 업그레이드`);
          if (isExactCurrent) {
            paidActionLabel = t('Current plan', '현재 사용 중');
          } else if (upgradingTier === tier.key) {
            paidActionLabel = t('Redirecting to Shopify…', 'Shopify 결제로 이동 중…');
          } else if (isSameTier) {
            paidActionLabel = isAnnual
              ? t('Switch to Annual', '연간 결제로 전환')
              : t('Switch to Monthly', '월간 결제로 전환');
          } else if (tierRank < currentRank) {
            paidActionLabel = t(`Downgrade to ${shortName}`, `${shortName} 플랜으로 다운그레이드`);
          }

          return (
            <div
              key={tier.key}
              className={`plans-card${tier.recommended ? ' plans-card--recommended' : ''}`}
              data-plan-card={tier.key}
            >
              <div className="plans-card-header">
                <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
                  <s-heading>{tier.name}</s-heading>
                  <s-stack direction="inline" gap="small-200">
                    {isSameTier && <s-badge tone="success">{currentBadgeLabel}</s-badge>}
                    {tier.recommended && <s-badge tone="info">{t('Recommended', '추천')}</s-badge>}
                  </s-stack>
                </s-stack>
              </div>

              <div className="plans-card-price">
                <s-stack direction="inline" gap="small-200" alignItems="baseline">
                  <span className="plans-price-figure tabular">{displayPrice}</span>
                  <s-text color="subdued">{displayPeriod}</s-text>
                </s-stack>
                <s-text color="subdued">
                  {isAnnual && tier.annualBillingNote
                    ? t(tier.annualBillingNote[0], tier.annualBillingNote[1])
                    : tier.key !== 'free'
                      ? t('Billed monthly via Shopify', 'Shopify 월간 결제')
                      : t('Free forever · No credit card', '평생 무료 · 카드 불필요')}
                </s-text>
              </div>

              <s-divider />

              <div className="plans-card-body">
                <s-text type="strong">
                  {t(tier.limitSummary[0], tier.limitSummary[1])}
                </s-text>

                <s-unordered-list>
                  {tier.features.map(([en, ko]) => (
                    <s-list-item key={en}>{t(en, ko)}</s-list-item>
                  ))}
                </s-unordered-list>
              </div>

              <div className="plans-card-footer">
                {tier.key === 'free' ? (
                  <s-button
                    variant="secondary"
                    inlineSize="fill"
                    disabled={
                      (isExactCurrent ||
                        isBusy ||
                        (!canUpgrade && !sandboxInteractive)) ||
                      undefined
                    }
                    onClick={() => {
                      if (isExactCurrent || isBusy) return;
                      if (canUpgrade) {
                        setDowngradeError(null);
                        setBillingStatus(null);
                        setDowngradeModalOpen(true);
                      } else if (sandboxInteractive) {
                        onSelectSandboxPlan?.('free');
                        setBillingStatus({
                          kind: 'ok',
                          text: t(
                            'Switched sandbox preview to Free (50 variants/job · 3 monthly edits · 1 rollback/mo).',
                            '샌드박스 미리보기를 Free 플랜(작업당 50개 · 월 3회 수정 · 월 1회 복원)으로 전환했습니다.',
                          ),
                        });
                      }
                    }}
                  >
                    {isExactCurrent
                      ? t('Current plan', '현재 사용 중')
                      : t('Downgrade to Free', 'Free 플랜으로 다운그레이드')}
                  </s-button>
                ) : (
                  <s-button
                    variant={isPrimaryCta ? 'primary' : 'secondary'}
                    inlineSize="fill"
                    icon={
                      canUpgrade && !isExactCurrent && upgradingTier !== tier.key
                        ? 'arrow-up-right'
                        : undefined
                    }
                    loading={upgradingTier === tier.key || undefined}
                    disabled={
                      (isExactCurrent ||
                        isBusy ||
                        (!canUpgrade && !sandboxInteractive)) ||
                      undefined
                    }
                    onClick={() => {
                      if (isExactCurrent || isBusy) return;
                      if (canUpgrade) {
                        void handleSubscribe(tier.key as BillingTier);
                      } else if (sandboxInteractive) {
                        onSelectSandboxPlan?.(tier.key, interval);
                        const intervalLabel = isAnnual
                          ? t('Annual', '연간')
                          : t('Monthly', '월간');
                        setBillingStatus({
                          kind: 'ok',
                          text: t(
                            `Switched sandbox preview to ${shortName} (${intervalLabel}).`,
                            `샌드박스 미리보기를 ${shortName} (${intervalLabel}) 플랜으로 전환했습니다.`,
                          ),
                        });
                      }
                    }}
                  >
                    {paidActionLabel}
                  </s-button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmModal
        open={downgradeModalOpen}
        title={t('Downgrade to Free plan?', 'Free 플랜으로 다운그레이드할까요?')}
        warningText={t(
          'Your active paid subscription will be cancelled immediately with no further recurring charges, and the cancellation will be recorded in Shopify Admin Billing (Application charge history).',
          '현재 유료 구독이 즉시 취소되어 추가 정기 결제가 발생하지 않으며, 취소 내역은 Shopify 관리자 결제 내역(앱 요금 내역)에 기록됩니다.',
        )}
        errorText={downgradeError ?? undefined}
        summaryLines={[
          t(
            'The following Free tier limits will apply immediately:',
            '다음 Free 플랜 한도가 즉시 적용됩니다:',
          ),
        ]}
        bulletItems={[
          t('Up to 50 variants per job · 3 monthly edits', '작업당 최대 50개 옵션 · 월 3회 수정'),
          t('1 rollback per month · 1 snapshot (7-day retention)', '월 1회 복원 · 스냅샷 1개 (7일 보관)'),
          t('0 scheduled flash sales · 0 automatic product discounts', '예약 타임세일 0개 · 자동 상품 할인 0개'),
        ]}
        confirmLabel={t('Downgrade to Free', 'Free 플랜으로 다운그레이드')}
        destructive
        loading={cancelling}
        onConfirm={handleConfirmDowngradeToFree}
        onCancel={() => {
          setDowngradeModalOpen(false);
          setDowngradeError(null);
        }}
      />
    </s-stack>
  );
}
