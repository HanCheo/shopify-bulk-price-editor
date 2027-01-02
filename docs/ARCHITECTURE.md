# Inkbevel Bulk Editor — System Architecture

> **Status:** Production v1 (`1.2.3`, Cloud Run revision `takt-00028-5bc`) is under Shopify App Store review. Staged v2 & Premium Moat PRs are documented here for post-approval rollout without altering live v1 billing or `shopify.app.toml`.

---

## 1. End-to-End System Topology

```mermaid
flowchart LR
  subgraph Edge["Public Edge & Marketing"]
    CF["Cloudflare DNS / TLS"]
    GHP["GitHub Pages (inkbevel.com, /demo/, SEO tools)"]
  end

  subgraph Shopify["Shopify Admin & APIs"]
    ADMIN["Shopify Admin Embedded iframe (App Bridge 4 + Polaris 2.0)"]
    GQL["Shopify Admin GraphQL API (2026-01)"]
    WH["Shopify Webhooks (HMAC-SHA256)"]
  end

  subgraph GCP["GCP us-east4 (Project: shopify-takt)"]
    CR["Cloud Run Service: price.inkbevel.com (Express + Static SPA)"]
    SCHED["Cloud Scheduler (takt-sale-tick -> POST /api/cron/tick)"]
    SM["Secret Manager (SHOPIFY_API_KEY, SHOPIFY_API_SECRET, CRON_SECRET)"]
    FS["Firestore Native (default DB + TTL job_snapshots.expiresAt)"]
    AR["Artifact Registry (Docker image, single active digest)"]
  end

  subgraph Engines["Backend Application Modules (server/src)"]
    CORE["Core Engines: engine.ts · markets.ts · discounts.ts · scheduler.ts"]
    MOAT1["Moat #1: Discount-Stacking Margin Simulator (PR #47)"]
    MOAT2["Moat #2: EU Omnibus 30-Day Price Ledger (staged)"]
    MOAT3["Moat #3: Markets VAT · FX · Shipping Margin Lock (marketsMarginLock.ts)"]
    MOAT4["Moat #4: Always-On Margin Drift Monitor + SSRF-Safe Webhook (marginDriftMonitor.ts)"]
  end

  EXT["Merchant HTTPS Alert Endpoint (SSRF-verified, no redirects, 5s timeout)"]

  CF --> GHP
  CF --> CR
  ADMIN -->|"Bearer App Bridge ID Token (HS256)"| CR
  WH -->|"X-Shopify-Hmac-Sha256"| CR
  SCHED -->|"x-cron-secret"| CR
  SM -.->|"runtime secrets"| CR
  AR -.->|"container image"| CR
  CR --> CORE
  CR --> MOAT1
  CR --> MOAT2
  CR --> MOAT3
  CR --> MOAT4
  CORE --> FS
  MOAT3 --> FS
  MOAT4 --> FS
  CORE --> GQL
  MOAT3 --> GQL
  MOAT4 --> GQL
  MOAT4 -->|"POST JSON (public HTTPS only)"| EXT
```

### Runtime & Persistence Layers
- **Frontend (`web/`):** React 18 + TypeScript + Vite SPA built with Shopify Polaris 2.0 web components (`s-page`, `s-section`, `s-table`, `s-modal`, `usePolarisModal`). In production (`server/src/index.ts`), Express dynamically injects `<meta name="shopify-api-key">` and `app-bridge.js` into `web/dist/index.html` while setting strict `frame-ancestors` CSP for valid `?shop=` domains. On `inkbevel.com/demo/`, the same SPA runs in zero-backend Interactive Sandbox mode (`localStorage`).
- **Backend (`server/`):** Express + TypeScript (`NodeNext`), compiled via `tsc`, hosted on Cloud Run (`us-east4`, `min_instance_count = 0`, single container serving API + built SPA).
- **Multi-Backend Store Abstraction (`server/src/store.ts`):**
  1. **Firestore Native (Production Default):** Stores `shops/{shop}`, `shops/{shop}/jobs/{id}`, `job_snapshots/{jobId}` (gzip-compressed inline `<= 700 KB` or chunked subcollection with TTL `expiresAt`), `schedules/{id}`, `margin_drift_configs/{shop}`, and `shops/{shop}/margin_drift_alerts/{id}`. Queries use single-field filters so zero composite indexes are required.
  2. **PostgreSQL (`server/schema.sql`, optional `DATABASE_URL`):** Relational schema for Fly.io / Render / Supabase / Neon deployments (`shops`, `price_jobs`, `price_snapshots`, `scheduled_sales`, `margin_drift_configs`, `margin_drift_alerts`).
  3. **JSON File Store (Local Dev Fallback):** Persists to `server/data/store.json` with pre-seeded demo catalog, markets, discounts, and jobs.
- **Background Scheduler (`POST /api/cron/tick`):** Triggered by Cloud Scheduler (`takt-sale-tick`, authenticated via timing-safe SHA-256 comparison on `x-cron-secret`). Executes scheduled flash-sale start/revert transitions with lease locking, periodic new-product sync, snapshot pruning, and bounded per-tick Margin Drift scans (`maxShops = 10` per tick, isolated per-shop error handling).

---

## 2. Auth, Billing, Webhook HMAC & CSRF Flow

```mermaid
sequenceDiagram
  autonumber
  actor Merchant
  participant Admin as "Shopify Admin (App Bridge 4)"
  participant API as "Cloud Run API (server/src/index.ts)"
  participant Store as "Firestore / Postgres"
  participant Shopify as "Shopify OAuth & GraphQL"

  Note over Merchant,Shopify: A. Embedded Session & Expiring Offline Token Exchange
  Merchant->>Admin: Open Inkbevel Bulk Editor
  Admin->>API: GET /api/products (Authorization: Bearer <HS256 ID Token>)
  API->>API: verifySessionToken (HS256, aud, exp/nbf ±5s, dest, iss)
  API->>Store: getShop(verified.shop)
  alt First embedded request (no offline token stored)
    API->>Shopify: Token Exchange (grant_type=token-exchange, expiring=1)
    Shopify-->>API: offline accessToken + refreshToken + expiry
    API->>Store: upsertShop(shop, tokens, plan='free')
  end
  API->>Shopify: Admin GraphQL (auto-refreshes token within 60s of expiry)
  API-->>Admin: 200 JSON (or 401 + X-Shopify-Retry-Invalid-Session-Request: 1)

  Note over Merchant,Shopify: B. Legacy OAuth Install CSRF Protection
  Merchant->>API: GET /api/auth?shop=store.myshopify.com
  API-->>Merchant: 302 to /admin/oauth/authorize + HttpOnly HMAC-signed inkbevel_oauth_state cookie
  Shopify->>API: GET /api/auth/callback?shop=...&code=...&state=...&hmac=...
  API->>API: verifyQueryHmac + verifyOAuthStateCookie (timingSafeEqual)
  API->>Shopify: exchangeAccessToken (expiring=1)
  API->>Store: upsertShop / updateShopTokens
  API-->>Merchant: 302 to Embedded App URL

  Note over Merchant,Shopify: C. Managed Billing (Free / Growth / Pro / Scale)
  Merchant->>API: POST /api/billing/subscribe { tier, interval }
  API->>Shopify: Query shop.plan.partnerDevelopment (server-controlled test flag)
  API->>Shopify: appSubscriptionCreate (replacementBehavior: APPLY_IMMEDIATELY)
  Shopify-->>API: confirmationUrl + subscriptionId
  API-->>Admin: Return confirmationUrl (_top redirect to approve)
  Merchant->>API: POST /api/billing/cancel (Downgrade to Free)
  API->>Shopify: appSubscriptionCancel for active subscriptions
  API->>Store: updateShopPlan(shop, 'free')

  Note over Shopify,Store: D. Mandatory Compliance & Lifecycle Webhooks
  Shopify->>API: POST /api/webhooks/:topic (raw JSON + X-Shopify-Hmac-Sha256)
  API->>API: verifyWebhookHmac (fail-closed if secret missing)
  alt app/uninstalled or shop/redact
    API->>Store: deleteShop(shop) (purges tokens, jobs, snapshots, schedules, drift configs/alerts)
  else app_subscriptions/update
    API->>Shopify: fetchActiveSubscriptionPlan (fallback to webhook payload)
    API->>Store: updateShopPlan(shop, nextPlan)
  else products/create or products/update
    API->>Store: syncActiveSchedulesForShop (3.5s response budget)
  end
  API-->>Shopify: 200 { ok: true }
```

### Security Controls
- **Rate Limiting:** Per-IP (`120 req/min`, trusting `CF-Connecting-IP` only when peer IP matches published Cloudflare ranges) and per-shop (`60 req/min`) on `/api/*` (exempting HMAC-verified `/api/webhooks/*`).
- **Billing Tamper Resistance:** Client payloads cannot set `test: true`; test charges are enabled strictly via `SHOPIFY_BILLING_TEST=true` or live `shop.plan.partnerDevelopment` detection.
- **SSRF Protection on Outbound Margin Drift Webhooks (`server/src/marginDriftMonitor.ts`):**
  - Enforces `https:` only and rejects embedded URL credentials (`user:pass@`).
  - Blocks `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`, and single-label hostnames.
  - Blocks loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local/metadata (`169.254/16`, `fe80::/10`), CGNAT (`100.64/10`), multicast, unspecified (`0.0.0.0/8`, `::`), IPv6 ULA (`fc00::/7`), and IPv4-mapped IPv6 addresses both at config save and immediately before outbound `fetch`.
  - Outbound `fetch` enforces `redirect: 'error'` and `AbortSignal.timeout(5000)`.

---

## 3. Four Exclusive Premium Moat Engines & OAuth Scope Matrix

Inkbevel differentiates from low-ARPU bulk editors (`$9–$19/mo`) through four profit-protection and compliance engines designed for `$49–$119/mo` plans. All four moat engines run on the **existing v1 OAuth scopes** (`0` new scopes required).

| Capability / Engine | Status / Branch | Required Shopify OAuth Scopes | Extra Scopes Beyond v1? | Rollback / Audit Storage |
|---|---|---|---|---|
| **Core Bulk Price, Tags, Flash Sales, Markets, Auto Discounts** | Live v1 (`main`, `1.2.3`) | `read_products`, `write_products`, `read_inventory`, `write_inventory`, `read_markets`, `write_markets`, `read_discounts`, `write_discounts` | Baseline (8 scopes) | `price_jobs` + compressed `job_snapshots` |
| **v2 Competitiveness: CSV Import, Catalog & Multi-Location Inventory** | Staged (`PR #46`, `feat/v2-bulk-editor-competitiveness`) | Existing 8 scopes + `read_locations` | **+1 scope (`read_locations`)** | Existing `price_jobs` / snapshots |
| **Moat #1: Discount-Stacking Worst-Case Margin Simulator & Loss-SKU Audit** | Staged (`PR #47`, `feat/discount-stacking-margin-audit`) | `read_products`, `read_inventory`, `read_discounts` | **None (0 extra)** | Read-only simulation + 1-click fix handoff |
| **Moat #2: EU Omnibus 30-Day Prior-Price Compliance Ledger** | Staged (`feat/eu-omnibus-30d-ledger`) | `read_products`, `write_products` | **None (0 extra)** | Per-variant 30-day rolling lowest-price ledger |
| **Moat #3: Global Markets VAT · FX · Shipping Margin Lock & Upward Rounding** | Staged (`feat/markets-margin-lock-and-drift-guard`) | `read_products`, `read_inventory`, `read_markets`, `write_markets` | **None (0 extra)** | `price_jobs` (`kind='market_price'`) + full 1-Click Rollback snapshots |
| **Moat #4: Always-On Margin Drift Monitor & SSRF-Safe HTTPS Webhook Alerts** | Staged (`feat/markets-margin-lock-and-drift-guard`) | `read_products`, `read_inventory` | **None (0 extra)** | `margin_drift_configs` + `margin_drift_alerts` (JSON / Postgres / Firestore) |

### Moat #3 Exact Pricing Solver
For each variant with unit cost $c_{\text{base}}$, local FX rate $r$, VAT fraction $v = \text{vatPct}/100$, payment fee fraction $f = \text{paymentFeePct}/100$, fixed fee $F$, international shipping $s_{\text{local}}$, and target net margin $m = \text{targetNetMarginPct}/100$:

- Local COGS: $c_{\text{local}} = c_{\text{base}} \cdot r$
- Tax-inclusive minimum gross price:
  $$P_{\min,\text{incl}} = \frac{c_{\text{local}} + s_{\text{local}} + F}{\frac{1 - m}{1 + v} - f}$$
- Tax-exclusive minimum list price (checkout adds VAT and processor charges fee on customer total $P(1+v)$):
  $$P_{\min,\text{excl}} = \frac{c_{\text{local}} + s_{\text{local}} + F}{1 - m - f(1 + v)}$$
- Feasibility check: denominator must exceed $10^{-6}$, otherwise API returns `400 ValidationError`.
- Upward psychological rounding (`none`, `dot99`, `dot95`, `dot00`, `krw900`, `jpy980`) always rounds **up** to the smallest valid ending $\ge P_{\min}$ so realized net margin never drops below target floor.

---

## 4. Post-`1.2.3`-Approval Release Pipeline

Do **not** execute this sequence until Shopify App Review approves `1.2.3` (`takt-00028-5bc`).

```mermaid
flowchart TD
  A["Shopify App Review approves v1.2.3 (takt-00028-5bc)"] --> B["Merge Staged PRs in order (rebase each onto origin/main)"]
  B --> B1["1. PR #46: v2 Competitiveness (adds read_locations)"]
  B1 --> B2["2. PR #47: Moat #1 Discount-Stacking Simulator"]
  B2 --> B3["3. Moat #2 EU Omnibus 30-Day Ledger"]
  B3 --> B4["4. Moat #3 & #4 Markets Margin Lock + Drift Guard"]
  B4 --> B5["5. Optional Pricing v2 PR (updates PLAN_LIMITS & PlansDeployView)"]
  B5 --> C["Update shopify.app.toml & Cloud Run SCOPES (+read_locations)"]
  C --> D["Run shopify app deploy (publishes updated config & scopes)"]
  D --> E["Build & push container image -> Deploy Cloud Run (price.inkbevel.com)"]
  E --> F["Verify GET /health, /api/markets/margin-lock/preview, /api/margin-drift/status, /api/cron/tick"]
  F --> G["Prune superseded Artifact Registry images by status.imageDigest (keep active digest only)"]
```

### Operational Release Checklist
1. **Rebase & Merge Order:** Merge PR #46 first (introduces `read_locations` & shared catalog/inventory editors), then rebase and merge PR #47 (Moat #1), Moat #2 (EU Omnibus), Moat #3 & #4 (this PR), and finally the Pricing v2 billing PR once ready.
2. **Scope Sync (`SCOPES`):** Add `read_locations` to both `shopify.app.toml` (`[access_scopes]`) and Cloud Run `SCOPES` env var (`infra/terraform/main.tf` / `scripts/deploy-cloudrun.sh`) before running `shopify app deploy`.
3. **Cloud Run Rollout & Smoke Verification:** Build with `./infra/terraform/tf-personal.sh build-image` (or `./scripts/deploy-cloudrun.sh`), apply revision, verify `GET https://price.inkbevel.com/health` (`mode: "firestore"`), and verify `POST /api/cron/tick` reports `driftChecked` without impacting flash-sale ticks.
4. **Artifact Registry Cleanup:** Inspect the serving revision's `status.imageDigest` (`gcloud run services describe ... --format='value(status.latestReadyRevisionName)'` and revision `spec.containers[0].image`) and prune all older untagged/superseded digests so AR stays within the single-active-image cost guardrail.
