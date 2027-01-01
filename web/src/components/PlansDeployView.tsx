import { useState } from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import { isEmbeddedShopify, subscribeToPlan } from '../lib/storeClient';
import type { BillingInterval, BillingTier, PlanKey } from '../types';

interface Props {
  mode: 'live' | 'sandbox';
  currentPlan?: PlanKey;
}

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
    limitSummary: ['Up to 200 variants/job · 200 monthly edits', '작업당 최대 200개 옵션 · 월 200건 수정'],
    recommended: false,
    features: [
      ['Up to 200 variants per job', '작업당 최대 200개 옵션'],
      ['200 monthly variant edits', '월 200건 옵션 가격 수정'],
      ['Up to 2 active flash sales', '진행 중 타임세일 최대 2개'],
      ['Up to 2 automatic product discounts', '자동 상품 할인 최대 2개'],
      ['3 rollback snapshots · 7-day retention', '복원 스냅샷 3개 · 7일 보관'],
      ['Net-margin floor guardrail (fees & shipping) & bulk tags', '순마진 하한 가드레일(수수료·배송비) · 대량 태그'],
    ],
  },
  {
    key: 'growth',
    name: 'Inkbevel Price Growth',
    monthlyPrice: '$6.99',
    annualMonthlyEq: '$4.92',
    annualBillingNote: ['Billed $59/yr · Save 30%', '연 $59 일시 결제 · 30% 절약'],
    limitSummary: ['Up to 1,000 variants/job · Unlimited monthly', '작업당 최대 1,000개 옵션 · 월 무제한'],
    recommended: false,
    features: [
      ['Up to 1,000 variants per job', '작업당 최대 1,000개 옵션'],
      ['Unlimited monthly variant edits', '월 옵션 수정 횟수 무제한'],
      ['Up to 10 active flash sales with auto-revert', '자동 복원 타임세일 최대 10개'],
      ['Up to 10 automatic product discounts', '자동 상품 할인 최대 10개'],
      ['10 rollback snapshots · 30-day retention', '복원 스냅샷 10개 · 30일 보관'],
      ['Deterministic quick-command bar & net-margin guardrail', '빠른 명령어 바 · 순마진 가드레일'],
    ],
  },
  {
    key: 'pro',
    name: 'Inkbevel Price Pro',
    monthlyPrice: '$14.99',
    annualMonthlyEq: '$9.92',
    annualBillingNote: ['Billed $119/yr · Save 34%', '연 $119 일시 결제 · 34% 절약'],
    limitSummary: ['Up to 2,500 variants/job · Unlimited monthly', '작업당 최대 2,500개 옵션 · 월 무제한'],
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
    monthlyPrice: '$29.99',
    annualMonthlyEq: '$19.92',
    annualBillingNote: ['Billed $239/yr · Save 34%', '연 $239 일시 결제 · 34% 절약'],
    limitSummary: ['Up to 5,000 variants/job · Unlimited monthly', '작업당 최대 5,000개 옵션 · 월 무제한'],
    recommended: false,
    features: [
      ['Up to 5,000 variants per job', '작업당 최대 5,000개 옵션'],
      ['Unlimited automatic product discounts', '자동 상품 할인 무제한'],
      ['Up to 50 active flash sales with auto-revert', '자동 복원 타임세일 최대 50개'],
      ['Market Price Editor (multi-currency overrides)', '마켓 가격 편집기 (다중 통화 고정가)'],
      ['Unit cost & net-margin editor · 25 snapshots (30d)', '원가·순마진 일괄 편집 · 스냅샷 25개 (30일)'],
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
    <div>
      <section className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              {t(
                'All-in-One Shopify Operations Suite + Margin Floor Guardrail',
                '올인원 Shopify 가격 운영 콘솔 + 마진 하한 가드레일',
              )}
            </h2>
            <p className="panel-subtitle">
              {t(
                'Bulk price editing, scheduled flash sales, 1-click rollback snapshots, and bulk tag updates in one embedded console',
                '대량 가격 수정, 타임세일 예약, 1-클릭 복원 스냅샷, 대량 태그 편집을 하나의 관리자 화면에서 처리합니다',
              )}
            </p>
          </div>
          <div className="plans-header-controls">
            <div className="interval-toggle" role="group" aria-label={t('Billing interval', '결제 주기')}>
              <button
                type="button"
                className={`interval-btn ${interval === 'EVERY_30_DAYS' ? 'active' : ''}`}
                aria-pressed={interval === 'EVERY_30_DAYS'}
                onClick={() => setInterval('EVERY_30_DAYS')}
              >
                {t('Monthly', '월간')}
              </button>
              <button
                type="button"
                className={`interval-btn ${interval === 'ANNUAL' ? 'active' : ''}`}
                aria-pressed={interval === 'ANNUAL'}
                onClick={() => setInterval('ANNUAL')}
              >
                {t('Annual (Save up to 34%)', '연간 (최대 34% 할인)')}
              </button>
            </div>
            <span className="badge badge-success">
              <ShieldCheck size={12} aria-hidden="true" />
              {t('Shopify Managed Billing', 'Shopify 공식 결제')}
            </span>
          </div>
        </div>
        {!canUpgrade && (
          <div className="panel-body" style={{ paddingTop: 12, paddingBottom: 12 }}>
            <p className="product-meta" style={{ margin: 0 }}>
              {t(
                'Interactive sandbox mode: start on the forever-free tier in your Shopify store and upgrade anytime via Shopify Billing.',
                '샌드박스 모드입니다. Shopify 스토어에 설치하면 무료 플랜으로 바로 시작하고 필요할 때 Shopify 결제로 업그레이드할 수 있습니다.',
              )}
            </p>
          </div>
        )}
      </section>

      {billingStatus && (
        <div
          className={`toast-bar ${billingStatus.kind === 'error' ? 'error' : ''}`}
          role={billingStatus.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{billingStatus.text}</span>
        </div>
      )}

      <div className="plans-grid">
        {TIERS.map((tier) => {
          const isAnnual = interval === 'ANNUAL';
          const isCurrent = currentPlan === tier.key;
          const displayPrice = isAnnual ? tier.annualMonthlyEq : tier.monthlyPrice;
          const displayPeriod = t('/mo', '/월');
          return (
            <div className={`plan-card ${tier.recommended ? 'recommended' : ''}`} key={tier.key}>
              <div className="plan-card-head">
                <strong style={{ fontSize: 15 }}>{tier.name}</strong>
                <div className="plan-badges">
                  {isCurrent && <span className="badge badge-success">{t('Current', '현재 플랜')}</span>}
                  {tier.recommended && <span className="badge badge-success">{t('Recommended', '추천')}</span>}
                </div>
              </div>
              <div className="tabular">
                <span className="plan-price">{displayPrice}</span>
                <span className="product-meta">{displayPeriod}</span>
                {isAnnual && tier.annualBillingNote ? (
                  <div className="product-meta" style={{ marginTop: 4 }}>
                    {t(tier.annualBillingNote[0], tier.annualBillingNote[1])}
                  </div>
                ) : tier.key !== 'free' ? (
                  <div className="product-meta" style={{ marginTop: 4 }}>
                    {t('Billed monthly via Shopify', 'Shopify 월간 결제')}
                  </div>
                ) : (
                  <div className="product-meta" style={{ marginTop: 4 }}>
                    {t('Free forever · No credit card', '평생 무료 · 카드 불필요')}
                  </div>
                )}
              </div>
              <div className="product-meta">
                <strong>{t(tier.limitSummary[0], tier.limitSummary[1])}</strong>
              </div>
              <ul className="plan-features">
                {tier.features.map(([en, ko]) => (
                  <li key={en}>{t(en, ko)}</li>
                ))}
              </ul>
              <div className="plan-action">
                {tier.key === 'free' ? (
                  <span className="product-meta">
                    {canUpgrade ? t('Included free tier', '기본 무료 플랜') : t('Active in sandbox', '샌드박스에서 활성화됨')}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`btn ${tier.recommended && !isCurrent ? 'btn-primary' : ''}`}
                    style={{ width: '100%' }}
                    disabled={!canUpgrade || isCurrent || upgradingTier !== null}
                    onClick={() => void handleUpgrade(tier.key as BillingTier)}
                  >
                    {isCurrent
                      ? t('Current plan', '현재 사용 중')
                      : upgradingTier === tier.key
                        ? t('Redirecting to Shopify…', 'Shopify 결제로 이동 중…')
                        : t(`Choose ${tier.name.replace('Inkbevel Price ', '')}`, `${tier.name.replace('Inkbevel Price ', '')} 플랜 선택`)}
                    {!isCurrent && upgradingTier !== tier.key && (
                      <ArrowUpRight size={14} aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
