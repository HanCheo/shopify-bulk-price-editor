import { ShieldCheck } from 'lucide-react';

export function PlansDeployView() {
  const tiers = [
    {
      name: 'Free Sandbox',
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
      name: 'Growth',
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
      name: 'Plus',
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
      name: 'Pro',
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
            Shopify Managed Billing (`appSubscriptionCreate`)
          </span>
        </div>
      </section>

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
