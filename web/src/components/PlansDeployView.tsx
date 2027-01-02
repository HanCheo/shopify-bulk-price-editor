import { useState } from 'react';
import { useLocale } from '../lib/i18n';
import { isEmbeddedShopify, subscribeToPlan } from '../lib/storeClient';
import type { BillingInterval, BillingTier, PlanKey } from '../types';
import { PolarisBanner } from './PolarisPrimitives';

interface Props {
  mode: 'live' | 'sandbox';
  currentPlan?: PlanKey;
  onSelectSandboxPlan?: (plan: PlanKey) => void;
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
      ['Unlimited live price & net-margin previews', '실시간 가격·순마진 미리보기 무제한'],
      ['Up to 50 variants/job · 3 monthly edits', '작업당 최대 50개 옵션 · 월 3회 수정'],
      ['1 rollback/mo · 1 snapshot (7-day retention)', '월 1회 복원 · 스냅샷 1개 (7일 보관)'],
      ['Net-margin floor guardrail & bulk tag editor', '순마진 하한 가드레일 · 대량 태그 편집'],
      ['Scheduled flash sales & auto discounts: Paid plans', '예약 타임세일·자동 할인: 유료 플랜 전용'],
    ],
  },
  {
    key: 'growth',
    name: 'Inkbevel Bulk Editor Growth',
    monthlyPrice: '$9.99',
    annualMonthlyEq: '$7.00',
    annualBillingNote: ['Billed $84/yr · Save 30%', '연 $84 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 1,000 variants/job · Unlimited monthly edits',
      '작업당 최대 1,000개 옵션 · 월 수정 무제한',
    ],
    recommended: false,
    features: [
      ['Up to 1,000 variants/job · Unlimited monthly edits', '작업당 최대 1,000개 옵션 · 월 수정 무제한'],
      ['Up to 10 active flash sales with auto-revert', '자동 복원 타임세일 최대 10개'],
      ['Up to 10 automatic product discounts', '자동 상품 할인 최대 10개'],
      ['10 snapshots · 30-day retention · Unlimited rollbacks', '스냅샷 10개 · 30일 보관 · 무제한 복원'],
      ['Saved rule presets & net-margin guardrail', '규칙 프리셋 저장 · 순마진 가드레일'],
    ],
  },
  {
    key: 'pro',
    name: 'Inkbevel Bulk Editor Pro',
    monthlyPrice: '$19.99',
    annualMonthlyEq: '$14.00',
    annualBillingNote: ['Billed $168/yr · Save 30%', '연 $168 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 2,500 variants/job · Unlimited monthly edits',
      '작업당 최대 2,500개 옵션 · 월 수정 무제한',
    ],
    recommended: true,
    features: [
      ['Up to 2,500 variants/job · Unlimited monthly edits', '작업당 최대 2,500개 옵션 · 월 수정 무제한'],
      ['Up to 20 active flash sales with auto-revert', '자동 복원 타임세일 최대 20개'],
      ['Up to 20 automatic product discounts', '자동 상품 할인 최대 20개'],
      ['Weekly recurring schedules & new-product auto-sync', '매주 반복 예약 · 신규 상품 자동 반영'],
      ['15 snapshots · 60-day retention · Unlimited rollbacks', '스냅샷 15개 · 60일 보관 · 무제한 복원'],
    ],
  },
  {
    key: 'scale',
    name: 'Inkbevel Bulk Editor Scale',
    monthlyPrice: '$39.99',
    annualMonthlyEq: '$28.00',
    annualBillingNote: ['Billed $336/yr · Save 30%', '연 $336 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 5,000 variants/job · Unlimited monthly edits',
      '작업당 최대 5,000개 옵션 · 월 수정 무제한',
    ],
    recommended: false,
    features: [
      ['Up to 5,000 variants/job · Unlimited monthly edits', '작업당 최대 5,000개 옵션 · 월 수정 무제한'],
      ['Up to 50 flash sales · Unlimited auto discounts', '타임세일 최대 50개 · 자동 할인 무제한'],
      ['Shopify Markets multi-currency price editor', 'Shopify Markets 다중 통화 가격 편집기'],
      ['Bulk unit cost & net-margin editor', '원가·순마진 일괄 편집'],
      ['25 snapshots · 90-day retention · Unlimited rollbacks', '스냅샷 25개 · 90일 보관 · 무제한 복원'],
    ],
  },
];

export function PlansDeployView({ mode, currentPlan, onSelectSandboxPlan }: Props) {
  const { t } = useLocale();
  const [interval, setInterval] = useState<BillingInterval>('ANNUAL');
  const [upgradingTier, setUpgradingTier] = useState<BillingTier | null>(null);
  const [billingStatus, setBillingStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const canUpgrade = mode === 'live' || isEmbeddedShopify();

  async function handleUpgrade(tier: BillingTier) {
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
          const isCurrent = currentPlan === tier.key;
          const displayPrice = isAnnual ? tier.annualMonthlyEq : tier.monthlyPrice;
          const displayPeriod = t('/mo', '/월');
          const shortName = tier.name.replace('Inkbevel Bulk Editor ', '');
          const sandboxInteractive = !canUpgrade && Boolean(onSelectSandboxPlan);
          const isPrimaryCta =
            tier.recommended &&
            !isCurrent &&
            (!currentPlan || TIER_RANK[tier.key] > TIER_RANK[currentPlan]);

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
                    {isCurrent && <s-badge tone="success">{t('Current', '현재 플랜')}</s-badge>}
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
                    disabled={(isCurrent || !sandboxInteractive) || undefined}
                    onClick={() => {
                      if (!sandboxInteractive || isCurrent) return;
                      onSelectSandboxPlan?.('free');
                      setBillingStatus({
                        kind: 'ok',
                        text: t(
                          'Switched sandbox preview to Free (1 rollback/mo · 7-day retention).',
                          '샌드박스 미리보기를 Free 플랜(월 1회 복원 · 7일 보관)으로 전환했습니다.',
                        ),
                      });
                    }}
                  >
                    {isCurrent
                      ? t('Current plan', '현재 사용 중')
                      : sandboxInteractive
                        ? t('Preview Free', 'Free 플랜 체험')
                        : t('Included free tier', '기본 무료 플랜')}
                  </s-button>
                ) : (
                  <s-button
                    variant={isPrimaryCta ? 'primary' : 'secondary'}
                    inlineSize="fill"
                    icon={
                      canUpgrade && !isCurrent && upgradingTier !== tier.key
                        ? 'arrow-up-right'
                        : undefined
                    }
                    loading={upgradingTier === tier.key || undefined}
                    disabled={
                      (isCurrent ||
                        upgradingTier !== null ||
                        (!canUpgrade && !sandboxInteractive)) ||
                      undefined
                    }
                    onClick={() => {
                      if (canUpgrade) {
                        void handleUpgrade(tier.key as BillingTier);
                      } else if (sandboxInteractive) {
                        onSelectSandboxPlan?.(tier.key);
                        setBillingStatus({
                          kind: 'ok',
                          text: t(
                            `Switched sandbox preview to ${shortName} — unlimited rollbacks unlocked.`,
                            `샌드박스 미리보기를 ${shortName} 플랜으로 전환했습니다 — 무제한 복원이 활성화되었습니다.`,
                          ),
                        });
                      }
                    }}
                  >
                    {isCurrent
                      ? t('Current plan', '현재 사용 중')
                      : upgradingTier === tier.key
                        ? t('Redirecting to Shopify…', 'Shopify 결제로 이동 중…')
                        : t(`Choose ${shortName}`, `${shortName} 플랜 선택`)}
                  </s-button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </s-stack>
  );
}
