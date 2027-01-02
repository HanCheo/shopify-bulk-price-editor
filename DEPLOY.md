# Deploying Inkbevel Bulk Editor to Shopify App Store

Inkbevel Bulk Editor ships with `shopify.app.toml`, `Dockerfile`, `infra/terraform/`, `fly.toml`, `render.yaml`, and `server/schema.sql` so you can deploy in three steps.

## 1. Create the App in Shopify Partners
1. Open **Shopify Partners -> Apps -> Create app** (manually).
2. Copy the **Client ID** (`SHOPIFY_API_KEY`) and **Client Secret** (`SHOPIFY_API_SECRET`).
3. Update `shopify.app.toml` with your `client_id` and production `application_url` / `redirect_urls` (`https://<your-domain>/api/auth/callback`).
4. Required scopes: `read_products,write_products,read_inventory,write_inventory,read_locations,read_markets,write_markets,read_discounts,write_discounts`. When upgrading an existing Cloud Run deployment (Terraform `shopify_scopes` or `SCOPES` env var), include `read_locations` so `GET /api/locations` and `POST /api/inventory/apply` work after `shopify app deploy` and merchant re-authorization; existing sessions without `read_locations` fall back gracefully with an inline warning in the Inventory tab. Compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`, `app/uninstalled`) are pre-wired in `server/src/index.ts`.

## 2. Deploy Backend + Storage

### Option 1A — Terraform (Personal GCP Account, `us-east4`, Cloud Run + Firestore `$0/mo` Default)
Use the flat Terraform stack in [`infra/terraform/`](./infra/terraform/README.md) with isolated credentials (`CLOUDSDK_CONFIG="$HOME/.config/gcloud-personal-pricepulse"`), **Google Cloud Firestore (`(default)`, Native mode, `us-east4`)** with automatic TTL on `job_snapshots.expiresAt`, Secret Manager, Artifact Registry (latest-only (1-version) retention), Cloud Run (`min_instance_count = 0`), and Cloud Scheduler:

```sh
cd infra/terraform
export GCP_ACCOUNT="you@gmail.com"
export GCP_PROJECT="your-personal-gcp-project"

./tf-personal.sh login
cp terraform.tfvars.example terraform.tfvars   # fill shopify_api_key, shopify_api_secret, cron_secret
./tf-personal.sh init && ./tf-personal.sh apply -target=google_artifact_registry_repository.docker
./tf-personal.sh build-image
./tf-personal.sh plan && ./tf-personal.sh apply
```

- **No external DB required:** Leaving `database_url` empty uses Firestore Native (`STORE_BACKEND=firestore`) with gzip-compressed single-document snapshots (`<= 700 KB` inline, chunked above that) and automatic per-plan snapshot pruning.
- **Optional PostgreSQL fallback:** Set `database_url` in `terraform.tfvars` (or `DATABASE_URL` env var) at any time to switch back to PostgreSQL (`server/schema.sql`).
- **GCP Budget Alert guardrail:** Set a low monthly Billing Budget alert (`$5`–`$10`) in GCP Billing so Firestore pay-as-you-go overages never surprise you.

See [infra/terraform/README.md](./infra/terraform/README.md) for Shopify Partners URL setup and optional GCS remote state.

### Option 1 — GCP Cloud Run (`us-east4`) + Cloud Scheduler (Manual CLI)
Run Cloud Run in `us-east4` (Northern Virginia, Tier 1 free tier) with `--min-instances=0`. Leave `DATABASE_URL` unset with `FIRESTORE_PROJECT_ID=$GCP_PROJECT` to use Firestore, or pass a PostgreSQL `DATABASE_URL` (Supabase or Neon in `us-east-1`).

1. Isolate your personal Google Cloud credentials so deployments never target an unintended default account or project—either pass explicit `GCP_ACCOUNT` and `GCP_PROJECT` environment variables per command (enforced by `./scripts/deploy-cloudrun.sh`) or create a dedicated `gcloud` named configuration (`gcloud config configurations create personal && gcloud auth login`).
2. Enable the required GCP APIs once on your personal project:
   ```sh
   export GCP_ACCOUNT="you@gmail.com"
   export GCP_PROJECT="your-personal-gcp-project"
   gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" \
     services enable run.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com firestore.googleapis.com
   ```
3. Deploy Cloud Run and configure the `takt-sale-tick` Cloud Scheduler job:
   ```sh
   export GCP_ACCOUNT="you@gmail.com"
   export GCP_PROJECT="your-personal-gcp-project"
   export SHOPIFY_API_KEY=...
   export SHOPIFY_API_SECRET=...
   export CRON_SECRET="$(openssl rand -hex 32)"
   # Optional PostgreSQL fallback: export DATABASE_URL="postgres://..."
   ./scripts/deploy-cloudrun.sh
   ```
4. **Free-tier scheduler cadence tip (`Firestore` / `Supabase` vs `Neon`):**
   - **Firestore / Supabase (default `* * * * *`):** Polling `POST /api/cron/tick` every 1 minute keeps flash-sale start/revert on-time while staying well inside Cloud Scheduler's 3 free jobs/account and Cloud Run's free tier.
   - **Neon (`SCHEDULER_CRON="*/15 * * * *"`):** Free Neon computes auto-suspend after 5 minutes of inactivity. Set `SCHEDULER_CRON="*/15 * * * *"` if using Neon.

### Option 2 — Fly.io (PostgreSQL)
```sh
fly launch --copy-config --no-deploy
fly postgres create --name takt-db
fly postgres attach takt-db
fly secrets set SHOPIFY_API_KEY=... SHOPIFY_API_SECRET=... HOST=https://<app>.fly.dev
fly deploy
```

### Option 3 — Render Blueprint (PostgreSQL)
1. Connect this repository in Render using `render.yaml`.
2. Fill `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, and `HOST` in the Render dashboard.
3. Render automatically provisions PostgreSQL (`takt-db`) and `server/src/store.ts` applies `server/schema.sql` on boot.

## 3. Install, Verify Billing, and Submit
1. Visit `https://<your-domain>/api/auth?shop=<your-dev-store>.myshopify.com` to complete OAuth install.
2. Verify `GET /health` returns `{ "ok": true, "mode": "firestore", "schedulerMode": "external" }` on Cloud Run (`"postgres"` when `DATABASE_URL` is configured).
3. Test a bulk price update (`productVariantsBulkUpdate`), tag update (`tagsAdd`/`tagsRemove`), lazy snapshot preview (`GET /api/jobs/:id`), and Managed Billing (Monthly & Annual intervals).
4. Keep `SHOPIFY_BILLING_TEST=false` in production (`shopify_billing_test = false` in `infra/terraform/terraform.tfvars`). `POST /api/billing/subscribe` automatically queries `shop.plan.partnerDevelopment` and passes `test: true` for Shopify Partner development stores (including App Review) while charging live merchants. Client payloads cannot override `test` mode.
5. Once `https://price.inkbevel.com/health` resolves with valid TLS, set `SHOPIFY_APP_URL=https://price.inkbevel.com` on Cloud Run, confirm the Privacy Policy URL is `https://inkbevel.com/privacy` in Shopify Partners, run `shopify app deploy`, and submit the app listing.

## 4. Shopify Embedded App Store Review Checklist (2026)
- **App Bridge (`shopify-api-key` + `app-bridge.js`):** When `SHOPIFY_API_KEY` is configured, `server/src/index.ts` dynamically injects `<meta name="shopify-api-key" ...>` and `https://cdn.shopify.com/shopifycloud/app-bridge.js` into `<head>` on `GET /` and SPA routes without modifying the static GitHub Pages build.
- **Session ID Token Verification (`HS256`):** Merchant API routes (`/api/products`, `/api/jobs*`, `/api/schedules*`, `/api/billing/status`, `/api/billing/subscribe`) require `Authorization: Bearer <idToken>`, validate `HS256` HMAC-SHA256 (`timingSafeEqual`), `aud`, `exp`/`nbf` (±5s skew), `dest`, and `iss`, bind the shop strictly from `verified.shop`, and return `401` with `X-Shopify-Retry-Invalid-Session-Request: 1` when missing/invalid.
- **2026 Expiring Offline Access Tokens:** Both token exchange and OAuth callback send `application/x-www-form-urlencoded` with `expiring=1`, persist `refreshToken` / `tokenExpiresAt` / `refreshTokenExpiresAt`, and automatically rotate tokens via `grant_type=refresh_token` (with a per-shop mutex and single session-token fallback on `401`) within 60 seconds of expiry.
- **IP Allowlist (Google Cloud ASN):** If you enable Shopify API IP allowlisting in Partners, include Google Cloud's egress ASN (`AS15169` / `AS396982`) or configure a static Cloud NAT egress IP for Cloud Run.
- **Frame Ancestors CSP:** `GET /` and SPA HTML routes emit `Content-Security-Policy: frame-ancestors https://<shop> https://admin.shopify.com;` for valid `?shop=` domains and `frame-ancestors 'none';` otherwise (without `X-Frame-Options`).
- **Compliance & Uninstall Webhooks:** `POST /api/webhooks/:topic` verifies `X-Shopify-Hmac-Sha256` (fail-closed when secret is empty) for `app/uninstalled`, `customers/data_request`, `customers/redact`, and `shop/redact`, purging shop records, jobs, snapshots, and schedules on uninstall/redact.
- **Privacy Policy URL:** Point the Shopify App Store listing Privacy Policy field to `https://<your-domain>/privacy` (served directly by `GET /privacy`, documenting 3–30 day snapshot retention and 24h post-revert purge).
- **Shopify Billing Verification:** Confirm `Inkbevel Bulk Editor Growth` (`$9.99/mo` or `$84/yr`), `Inkbevel Bulk Editor Pro` (`$19.99/mo` or `$168/yr`), and `Inkbevel Bulk Editor Scale` (`$39.99/mo` or `$336/yr`) upgrades in the Pricing tab call `POST /api/billing/subscribe` (auto-setting `test: true` on `partnerDevelopment` stores when `SHOPIFY_BILLING_TEST=false`) and redirect top-level (`_top`) to Shopify's `confirmationUrl`.
