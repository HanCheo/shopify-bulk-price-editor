import { useState } from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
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
  annualPrice: string;
  annualEffectiveMonthly: string | null;
  trialLabel: string | null;
  limitSummary: string;
  recommended: boolean;
  features: string[];
}

const TIERS: TierSpec[] = [
  {
    key: 'free',
    name: 'Inkbevel Price Free',
    monthlyPrice: '$0',
    annualPrice: '$0',
    annualEffectiveMonthly: null,
    trialLabel: null,
    limitSummary: 'Up to 200 variants/job · 200 monthly edits',
    recommended: false,
    features: [
      'Up to 200 variants per job',
      '200 monthly variant edits',
      'Up to 2 active flash sales',
      'Up to 2 automatic product discounts',
      '3 rollback snapshots · 7-day retention',
      'Margin floor guardrail & bulk tag editor',
    ],
  },
  {
    key: 'growth',
    name: 'Inkbevel Price Growth',
    monthlyPrice: '$6.99',
    annualPrice: '$67',
    annualEffectiveMonthly: '$5.58/mo billed annually',
    trialLabel: '7-day free trial',
    limitSummary: 'Up to 1,000 variants/job · Unlimited monthly',
    recommended: true,
    features: [
      'Up to 1,000 variants per job',
      'Unlimited monthly variant edits',
      'Up to 10 active flash sales with auto-revert',
      'Up to 10 automatic product discounts',
      '10 rollback snapshots · 30-day retention',
      'Deterministic quick-command bar & margin guardrail',
    ],
  },
  {
    key: 'pro',
    name: 'Inkbevel Price Pro',
    monthlyPrice: '$9.99',
    annualPrice: '$95',
    annualEffectiveMonthly: '$7.92/mo billed annually',
    trialLabel: '7-day free trial',
    limitSummary: 'Up to 2,500 variants/job · Unlimited monthly',
    recommended: false,
    features: [
      'Up to 2,500 variants per job',
      'Unlimited monthly variant edits',
      'Up to 20 active flash sales with auto-revert',
      'Up to 20 automatic product discounts',
      'Weekly recurring schedules & new-product auto-sync',
      '15 rollback snapshots · 30-day retention',
    ],
  },
  {
    key: 'scale',
    name: 'Inkbevel Price Scale',
    monthlyPrice: '$12.99',
    annualPrice: '$124',
    annualEffectiveMonthly: '$10.33/mo billed annually',
    trialLabel: '7-day free trial',
    limitSummary: 'Up to 5,000 variants/job · Unlimited monthly',
    recommended: false,
    features: [
      'Up to 5,000 variants per job',
      'Unlimited automatic product discounts',
      'Up to 50 active flash sales with auto-revert',
      'Market Price Editor (multi-currency overrides)',
      'Unit cost & margin editor · 25 rollback snapshots (30d)',
    ],
  },
];

export function PlansDeployView({ mode, currentPlan }: Props) {
  const [interval, setInterval] = useState<BillingInterval>('EVERY_30_DAYS');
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
        text: 'Opening Shopify billing approval in your store admin…',
      });
      window.open(confirmationUrl, '_top');
    } catch (err) {
      setBillingStatus({
        kind: 'error',
        text: `Unable to start Shopify billing: ${(err as Error).message}`,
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
              All-in-One Shopify Operations Suite + Margin Floor Guardrail
            </h2>
            <p className="panel-subtitle">
              Bulk price editing, scheduled flash sales, 1-click rollback snapshots, and bulk tag
              updates in one embedded console
            </p>
          </div>
          <div className="plans-header-controls">
            <div className="interval-toggle" role="group" aria-label="Billing interval">
              <button
                type="button"
                className={`interval-btn ${interval === 'EVERY_30_DAYS' ? 'active' : ''}`}
                aria-pressed={interval === 'EVERY_30_DAYS'}
                onClick={() => setInterval('EVERY_30_DAYS')}
              >
                Monthly
              </button>
              <button
                type="button"
                className={`interval-btn ${interval === 'ANNUAL' ? 'active' : ''}`}
                aria-pressed={interval === 'ANNUAL'}
                onClick={() => setInterval('ANNUAL')}
              >
                Annual (Save 20%)
              </button>
            </div>
            <span className="badge badge-success">
              <ShieldCheck size={12} aria-hidden="true" />
              Shopify Managed Billing
            </span>
          </div>
        </div>
        {!canUpgrade && (
          <div className="panel-body" style={{ paddingTop: 10, paddingBottom: 10 }}>
            <p className="product-meta" style={{ margin: 0 }}>
              Interactive sandbox mode: install Inkbevel Price in a Shopify store to start a 7-day free trial
              via Shopify Billing.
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
        {TIERS.map((t) => {
          const isAnnual = interval === 'ANNUAL';
          const displayPrice = isAnnual ? t.annualPrice : t.monthlyPrice;
          const displayPeriod = t.key === 'free' ? '/mo' : isAnnual ? '/yr' : '/mo';
          return (
            <div className={`plan-card ${t.recommended ? 'recommended' : ''}`} key={t.key}>
              <div className="plan-card-head">
                <strong style={{ fontSize: 15 }}>{t.name}</strong>
                <div className="plan-badges">
                  {currentPlan === t.key && <span className="badge badge-success">Current</span>}
                  {t.recommended && <span className="badge badge-success">Recommended</span>}
                  {t.trialLabel && <span className="badge badge-neutral">{t.trialLabel}</span>}
                </div>
              </div>
              <div className="tabular">
                <span className="plan-price">{displayPrice}</span>
                <span className="product-meta">{displayPeriod}</span>
                {isAnnual && t.annualEffectiveMonthly && (
                  <div className="product-meta" style={{ marginTop: 2 }}>
                    {t.annualEffectiveMonthly}
                  </div>
                )}
              </div>
              <div className="product-meta">
                <strong>{t.limitSummary}</strong>
              </div>
              <ul className="plan-features">
                {t.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="plan-action">
                {t.key === 'free' ? (
                  <span className="product-meta">
                    {canUpgrade ? 'Included free tier' : 'Active in sandbox'}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`btn ${t.recommended ? 'btn-primary' : ''}`}
                    style={{ width: '100%' }}
                    disabled={!canUpgrade || upgradingTier !== null}
                    onClick={() => void handleUpgrade(t.key as BillingTier)}
                  >
                    {upgradingTier === t.key
                      ? 'Redirecting to Shopify…'
                      : `Start 7-day trial · ${t.name}`}
                    {upgradingTier !== t.key && <ArrowUpRight size={14} aria-hidden="true" />}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Self-Host &amp; Shopify Partners Deployment (3 Steps)</h2>
            <p className="panel-subtitle">
              Pre-configured for Google Cloud Run + Firestore ($0/mo free tier default) or optional
              PostgreSQL fallback
            </p>
          </div>
        </div>
        <div className="panel-body">
          <ol className="deploy-steps">
            <li>
              <strong>Create app in Shopify Partners:</strong> set App URL and OAuth redirect{' '}
              <code>/api/auth/callback</code>, scopes{' '}
              <code>
                read_products,write_products,read_inventory,write_inventory,read_markets,write_markets,read_discounts,write_discounts
              </code>
              , and webhooks from <code>shopify.app.toml</code>.
            </li>
            <li>
              <strong>Deploy with Terraform on Cloud Run + Firestore:</strong> configure{' '}
              <code>shopify_api_key</code>, <code>shopify_api_secret</code>, and{' '}
              <code>cron_secret</code> in <code>infra/terraform/</code> (or optionally pass{' '}
              <code>DATABASE_URL</code> for PostgreSQL).
            </li>
            <li>
              <strong>Install on dev store &amp; verify billing:</strong> visit{' '}
              <code>/api/auth?shop=your-store.myshopify.com</code>, verify expiring offline token
              rotation and <code>appSubscriptionCreate</code> (<code>test: true</code>), then submit
              to Shopify App Store.
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
