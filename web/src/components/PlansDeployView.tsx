import { useState } from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { isEmbeddedShopify, subscribeToPlan } from '../lib/storeClient';

interface Props {
  mode: 'live' | 'sandbox';
}

type PaidTier = 'growth' | 'plus' | 'pro';

export function PlansDeployView({ mode }: Props) {
  const [upgradingTier, setUpgradingTier] = useState<PaidTier | null>(null);
  const [billingStatus, setBillingStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const canUpgrade = mode === 'live' || isEmbeddedShopify();

  const tiers: Array<{
    key: 'free' | PaidTier;
    name: string;
    price: string;
    period: string;
    limit: string;
    recommended: boolean;
    features: string[];
  }> = [
    {
      key: 'free',
      name: 'Takt Free',
      price: '$0',
      period: '/mo',
      limit: 'Up to 50 SKUs',
      recommended: false,
      features: [
        'Bulk price & compare-at editor',
        'Margin floor guardrail',
        '1-click rollback snapshots',
        'Bulk tag editor',
      ],
    },
    {
      key: 'growth',
      name: 'Takt Growth',
      price: '$7.99',
      period: '/mo',
      limit: 'Up to 500 SKUs',
      recommended: true,
      features: [
        'Everything in Free',
        'Scheduled flash sales + auto-revert',
        'Deterministic quick-command bar',
        'Shopify Managed Billing ready',
      ],
    },
    {
      key: 'plus',
      name: 'Takt Plus',
      price: '$9.99',
      period: '/mo',
      limit: 'Up to 2,500 SKUs',
      recommended: false,
      features: [
        'Everything in Growth',
        'High-volume GraphQL batching',
        'Full job audit log',
        'Priority rate-limit retry',
      ],
    },
    {
      key: 'pro',
      name: 'Takt Pro',
      price: '$11.99',
      period: '/mo',
      limit: 'Unlimited SKUs',
      recommended: false,
      features: [
        'Everything in Plus',
        'Unlimited variants & campaigns',
        'PostgreSQL snapshot persistence',
        'Self-host or Shopify App Store',
      ],
    },
  ];

  async function handleUpgrade(tier: PaidTier) {
    setUpgradingTier(tier);
    setBillingStatus(null);
    try {
      const { confirmationUrl } = await subscribeToPlan(tier);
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
              3-in-1 Shopify Operations Suite + Margin Floor Guardrail
            </h2>
            <p className="panel-subtitle">
              Replaces separate Bulk Price, Scheduled Flash Sale, and Bulk Tag apps in one embedded
              console with automated margin protection
            </p>
          </div>
          <span className="badge badge-success">
            <ShieldCheck size={12} aria-hidden="true" />
            Shopify Managed Billing
          </span>
        </div>
        {!canUpgrade && (
          <div className="panel-body" style={{ paddingTop: 10, paddingBottom: 10 }}>
            <p className="product-meta" style={{ margin: 0 }}>
              Interactive sandbox mode: install Takt in a Shopify store to activate live Shopify
              Billing upgrades.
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
        {tiers.map((t) => (
          <div className={`plan-card ${t.recommended ? 'recommended' : ''}`} key={t.name}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15 }}>{t.name}</strong>
              {t.recommended && <span className="badge badge-success">Most Popular</span>}
            </div>
            <div className="tabular">
              <span className="plan-price">{t.price}</span>
              <span className="product-meta">{t.period}</span>
            </div>
            <div className="product-meta">
              <strong>{t.limit}</strong>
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
                  onClick={() => void handleUpgrade(t.key as PaidTier)}
                >
                  {upgradingTier === t.key
                    ? 'Redirecting to Shopify…'
                    : `Upgrade to ${t.name}`}
                  {upgradingTier !== t.key && <ArrowUpRight size={14} aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Self-Host &amp; Shopify Partners Deployment (3 Steps)</h2>
            <p className="panel-subtitle">
              Pre-configured with `shopify.app.toml`, `Dockerfile`, `fly.toml`, `render.yaml`, and
              `server/schema.sql`
            </p>
          </div>
        </div>
        <div className="panel-body">
          <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <li>
              <strong>Create app in Shopify Partners:</strong> set App URL and OAuth redirect
              `/api/auth/callback`, scopes `read_products,write_products`, and GDPR webhooks from
              `shopify.app.toml`.
            </li>
            <li>
              <strong>Deploy backend + PostgreSQL:</strong> run `fly launch` (via `fly.toml`) or
              connect `render.yaml` on Render with `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `HOST`,
              and `DATABASE_URL`.
            </li>
            <li>
              <strong>Install on dev store &amp; verify billing:</strong> visit
              `/api/auth?shop=your-store.myshopify.com`, test `productVariantsBulkUpdate` and
              `appSubscriptionCreate` (`test: true`), then submit to Shopify App Store.
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
