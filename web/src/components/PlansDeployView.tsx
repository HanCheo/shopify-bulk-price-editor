import { useState } from 'react';
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  Divider,
  InlineGrid,
  InlineStack,
  List,
  Text,
} from '@shopify/polaris';
import { ArrowDiagonalIcon, ShieldCheckMarkIcon } from '@shopify/polaris-icons';
import { useLocale } from '../lib/i18n';
import { isEmbeddedShopify, subscribeToPlan } from '../lib/storeClient';
import type { BillingInterval, BillingTier, PlanKey } from '../types';

interface Props {
  mode: 'live' | 'sandbox';
  currentPlan?: PlanKey;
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
    name: 'Inkbevel Price Free',
    monthlyPrice: '$0',
    annualMonthlyEq: '$0',
    annualBillingNote: null,
    limitSummary: [
      'Unlimited live previews · 10 monthly edits',
      '실시간 미리보기 무제한 · 월 10건 수정',
    ],
    recommended: false,
    features: [
      ['Unlimited live price & net-margin previews', '실시간 가격·순마진 미리보기 무제한'],
      ['Up to 10 variants/job · 10 monthly edits', '작업당 최대 10개 옵션 · 월 10건 수정'],
      ['1 rollback snapshot · 3-day retention', '복원 스냅샷 1개 · 3일 보관'],
      ['Net-margin floor guardrail & bulk tag preview', '순마진 하한 가드레일 · 대량 태그'],
      ['Scheduled flash sales & auto discounts: Paid plans', '예약 타임세일·자동 할인: 유료 플랜 전용'],
    ],
  },
  {
    key: 'growth',
    name: 'Inkbevel Price Growth',
    monthlyPrice: '$9.99',
    annualMonthlyEq: '$7.00',
    annualBillingNote: ['Billed $84/yr · Save 30%', '연 $84 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 1,000 variants/job · Unlimited monthly',
      '작업당 최대 1,000개 옵션 · 월 무제한',
    ],
    recommended: false,
    features: [
      ['Up to 1,000 variants per job', '작업당 최대 1,000개 옵션'],
      ['Unlimited monthly variant edits', '월 옵션 수정 횟수 무제한'],
      ['Up to 10 active flash sales with auto-revert', '자동 복원 타임세일 최대 10개'],
      ['Up to 10 automatic product discounts', '자동 상품 할인 최대 10개'],
      ['10 rollback snapshots · 30-day retention', '복원 스냅샷 10개 · 30일 보관'],
      [
        'Deterministic quick-command bar & net-margin guardrail',
        '빠른 명령어 바 · 순마진 가드레일',
      ],
    ],
  },
  {
    key: 'pro',
    name: 'Inkbevel Price Pro',
    monthlyPrice: '$19.99',
    annualMonthlyEq: '$14.00',
    annualBillingNote: ['Billed $168/yr · Save 30%', '연 $168 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 2,500 variants/job · Unlimited monthly',
      '작업당 최대 2,500개 옵션 · 월 무제한',
    ],
    recommended: true,
    features: [
      ['Up to 2,500 variants per job', '작업당 최대 2,500개 옵션'],
      ['Unlimited monthly variant edits', '월 옵션 수정 횟수 무제한'],
      ['Up to 20 active flash sales with auto-revert', '자동 복원 타임세일 최대 20개'],
      ['Up to 20 automatic product discounts', '자동 상품 할인 최대 20개'],
      ['Weekly recurring schedules & new-product auto-sync', '매주 반복 예약 · 신규 상품 자동 반영'],
      ['15 rollback snapshots · 30-day retention', '복원 스냅샷 15개 · 30일 보관'],
    ],
  },
  {
    key: 'scale',
    name: 'Inkbevel Price Scale',
    monthlyPrice: '$39.99',
    annualMonthlyEq: '$28.00',
    annualBillingNote: ['Billed $336/yr · Save 30%', '연 $336 일시 결제 · 30% 절약'],
    limitSummary: [
      'Up to 5,000 variants/job · Unlimited monthly',
      '작업당 최대 5,000개 옵션 · 월 무제한',
    ],
    recommended: false,
    features: [
      ['Up to 5,000 variants per job', '작업당 최대 5,000개 옵션'],
      ['Unlimited automatic product discounts', '자동 상품 할인 무제한'],
      ['Up to 50 active flash sales with auto-revert', '자동 복원 타임세일 최대 50개'],
      ['Market Price Editor (multi-currency overrides)', '마켓 가격 편집기 (다중 통화 고정가)'],
      [
        'Unit cost & net-margin editor · 25 snapshots (30d)',
        '원가·순마진 일괄 편집 · 스냅샷 25개 (30일)',
      ],
    ],
  },
];

export function PlansDeployView({ mode, currentPlan }: Props) {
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
    <BlockStack gap="400">
      <Card>
        <BlockStack gap="300">
          <InlineStack align="space-between" blockAlign="center" gap="300" wrap>
            <BlockStack gap="100">
              <Text as="h2" variant="headingMd">
                {t(
                  'All-in-One Shopify Operations Suite + Margin Floor Guardrail',
                  '올인원 Shopify 가격 운영 콘솔 + 마진 하한 가드레일',
                )}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                {t(
                  'Bulk price editing, scheduled flash sales, 1-click rollback snapshots, and bulk tag updates in one embedded console',
                  '대량 가격 수정, 타임세일 예약, 1-클릭 복원 스냅샷, 대량 태그 편집을 하나의 관리자 화면에서 처리합니다',
                )}
              </Text>
            </BlockStack>

            <InlineStack align="start" gap="200" blockAlign="center" wrap>
              <ButtonGroup variant="segmented">
                <Button
                  pressed={interval === 'EVERY_30_DAYS'}
                  onClick={() => setInterval('EVERY_30_DAYS')}
                >
                  {t('Monthly', '월간')}
                </Button>
                <Button
                  pressed={interval === 'ANNUAL'}
                  onClick={() => setInterval('ANNUAL')}
                >
                  {t('Annual (Save 30%)', '연간 (30% 할인)')}
                </Button>
              </ButtonGroup>

              <Badge tone="success" icon={ShieldCheckMarkIcon}>
                {t('Shopify Managed Billing', 'Shopify 공식 결제')}
              </Badge>
            </InlineStack>
          </InlineStack>

          {!canUpgrade && (
            <>
              <Divider />
              <Text as="p" variant="bodySm" tone="subdued">
                {t(
                  'Interactive sandbox mode: start on the forever-free tier in your Shopify store and upgrade anytime via Shopify Billing.',
                  '샌드박스 모드입니다. Shopify 스토어에 설치하면 무료 플랜으로 바로 시작하고 필요할 때 Shopify 결제로 업그레이드할 수 있습니다.',
                )}
              </Text>
            </>
          )}
        </BlockStack>
      </Card>

      {billingStatus && (
        <Banner
          tone={billingStatus.kind === 'error' ? 'critical' : 'success'}
          onDismiss={() => setBillingStatus(null)}
        >
          <p>{billingStatus.text}</p>
        </Banner>
      )}

      <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
        {TIERS.map((tier) => {
          const isAnnual = interval === 'ANNUAL';
          const isCurrent = currentPlan === tier.key;
          const displayPrice = isAnnual ? tier.annualMonthlyEq : tier.monthlyPrice;
          const displayPeriod = t('/mo', '/월');

          return (
            <Card
              key={tier.key}
              background={tier.recommended ? 'bg-surface-secondary' : 'bg-surface'}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  height: '100%',
                  gap: 16,
                }}
              >
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                    <Text as="h3" variant="headingMd">
                      {tier.name}
                    </Text>
                    <InlineStack align="start" gap="100">
                      {isCurrent && <Badge tone="success">{t('Current', '현재 플랜')}</Badge>}
                      {tier.recommended && (
                        <Badge tone="info">{t('Recommended', '추천')}</Badge>
                      )}
                    </InlineStack>
                  </InlineStack>

                  <BlockStack gap="100">
                    <InlineStack gap="100" blockAlign="baseline">
                      <Text as="span" variant="heading2xl" numeric>
                        {displayPrice}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {displayPeriod}
                      </Text>
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {isAnnual && tier.annualBillingNote
                        ? t(tier.annualBillingNote[0], tier.annualBillingNote[1])
                        : tier.key !== 'free'
                          ? t('Billed monthly via Shopify', 'Shopify 월간 결제')
                          : t('Free forever · No credit card', '평생 무료 · 카드 불필요')}
                    </Text>
                  </BlockStack>

                  <Divider />

                  <Text as="p" variant="bodySm" fontWeight="semibold">
                    {t(tier.limitSummary[0], tier.limitSummary[1])}
                  </Text>

                  <List type="bullet">
                    {tier.features.map(([en, ko]) => (
                      <List.Item key={en}>{t(en, ko)}</List.Item>
                    ))}
                  </List>
                </BlockStack>

                <Box paddingBlockStart="200">
                  {tier.key === 'free' ? (
                    <Text as="p" variant="bodySm" tone="subdued">
                      {canUpgrade
                        ? t('Included free tier', '기본 무료 플랜')
                        : t('Active in sandbox', '샌드박스에서 활성화됨')}
                    </Text>
                  ) : (
                    <Button
                      variant={
                        tier.recommended &&
                        !isCurrent &&
                        (!currentPlan || TIER_RANK[tier.key] > TIER_RANK[currentPlan])
                          ? 'primary'
                          : 'secondary'
                      }
                      fullWidth
                      icon={!isCurrent && upgradingTier !== tier.key ? ArrowDiagonalIcon : undefined}
                      loading={upgradingTier === tier.key}
                      disabled={!canUpgrade || isCurrent || upgradingTier !== null}
                      onClick={() => void handleUpgrade(tier.key as BillingTier)}
                    >
                      {isCurrent
                        ? t('Current plan', '현재 사용 중')
                        : upgradingTier === tier.key
                          ? t('Redirecting to Shopify…', 'Shopify 결제로 이동 중…')
                          : t(
                              `Choose ${tier.name.replace('Inkbevel Price ', '')}`,
                              `${tier.name.replace('Inkbevel Price ', '')} 플랜 선택`,
                            )}
                    </Button>
                  )}
                </Box>
              </div>
            </Card>
          );
        })}
      </InlineGrid>
    </BlockStack>
  );
}
