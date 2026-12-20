# Deploying Takt (Takt: Bulk Price & Sale Sync) to Shopify App Store

Takt ships with `shopify.app.toml`, `Dockerfile`, `fly.toml`, `render.yaml`, and `server/schema.sql` so you can deploy in three steps.

## 1. Create the App in Shopify Partners
1. Open **Shopify Partners -> Apps -> Create app** (manually).
2. Copy the **Client ID** (`SHOPIFY_API_KEY`) and **Client Secret** (`SHOPIFY_API_SECRET`).
3. Update `shopify.app.toml` with your `client_id` and production `application_url` / `redirect_urls` (`https://<your-domain>/api/auth/callback`).
4. Required scopes: `read_products,write_products`. Compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`, `app/uninstalled`) are pre-wired in `server/src/index.ts`.

## 2. Deploy Backend + PostgreSQL

### Option 1A — Terraform (Personal GCP Account, `us-east4`, `$0/mo` Start)
Use the flat Terraform stack in [`infra/terraform/`](./infra/terraform/README.md) with isolated credentials (`CLOUDSDK_CONFIG="$HOME/.config/gcloud-personal-pricepulse"`), Secret Manager, Artifact Registry (2-version retention), Cloud Run (`min_instance_count = 0`), and Cloud Scheduler:

```sh
cd infra/terraform
export GCP_ACCOUNT="you@gmail.com"
export GCP_PROJECT="your-personal-gcp-project"

./tf-personal.sh login
cp terraform.tfvars.example terraform.tfvars   # fill 4 values (container_image defaults to :latest)
./tf-personal.sh init && ./tf-personal.sh apply -target=google_artifact_registry_repository.docker
./tf-personal.sh build-image
./tf-personal.sh plan && ./tf-personal.sh apply
```

See [infra/terraform/README.md](./infra/terraform/README.md) for Shopify Partners URL setup, Neon `*/15 * * * *` scheduler tuning, and optional GCS remote state.

### Option 1 — GCP Cloud Run (`us-east4`) + Cloud Scheduler + Supabase/Neon (`$0/mo` start)
Run Cloud Run in `us-east4` (Northern Virginia, Tier 1 free tier) with `--min-instances=0` and a free PostgreSQL database in `us-east-1` (Supabase or Neon) to minimize cross-region latency.

1. Create a free PostgreSQL database in `us-east-1` (Supabase Transaction/Session pooler or Neon pooled connection string with `sslmode=require`).
2. Isolate your personal Google Cloud credentials so deployments never target an unintended default account or project—either pass explicit `GCP_ACCOUNT` and `GCP_PROJECT` environment variables per command (enforced by `./scripts/deploy-cloudrun.sh`) or create a dedicated `gcloud` named configuration (`gcloud config configurations create personal && gcloud auth login`).
3. Enable the required GCP APIs once on your personal project:
   ```sh
   export GCP_ACCOUNT="you@gmail.com"
   export GCP_PROJECT="your-personal-gcp-project"
   gcloud --account="$GCP_ACCOUNT" --project="$GCP_PROJECT" \
     services enable run.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com
   ```
4. Deploy Cloud Run and configure the `takt-sale-tick` Cloud Scheduler job:
   ```sh
   export GCP_ACCOUNT="you@gmail.com"
   export GCP_PROJECT="your-personal-gcp-project"
   export SHOPIFY_API_KEY=...
   export SHOPIFY_API_SECRET=...
   export DATABASE_URL="postgres://..."
   export CRON_SECRET="$(openssl rand -hex 32)"
   ./scripts/deploy-cloudrun.sh
   ```
5. **Free-tier scheduler cadence tip (`Supabase` vs `Neon`):**
   - **Supabase (default `*/5 * * * *`):** Free databases stay always-on, so polling `POST /api/cron/tick` every 5 minutes keeps flash-sale start/revert responsive while staying inside Cloud Scheduler's 3 free jobs/account and Cloud Run's free tier.
   - **Neon (`SCHEDULER_CRON="*/15 * * * *"`):** Free Neon computes auto-suspend after 5 minutes of inactivity and have a monthly compute-hour budget. Set `SCHEDULER_CRON="*/15 * * * *"` (or pause the job when no sales are scheduled) so cron pings do not keep Neon compute awake continuously.

### Option 2 — Fly.io
```sh
fly launch --copy-config --no-deploy
fly postgres create --name takt-db
fly postgres attach takt-db
fly secrets set SHOPIFY_API_KEY=... SHOPIFY_API_SECRET=... HOST=https://<app>.fly.dev
fly deploy
```

### Option 3 — Render Blueprint
1. Connect this repository in Render using `render.yaml`.
2. Fill `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, and `HOST` in the Render dashboard.
3. Render automatically provisions PostgreSQL (`takt-db`) and `server/src/store.ts` applies `server/schema.sql` on boot.

## 3. Install, Verify Billing, and Submit
1. Visit `https://<your-domain>/api/auth?shop=<your-dev-store>.myshopify.com` to complete OAuth install.
2. Verify `GET /health` returns `{ "ok": true, "mode": "postgres", "schedulerMode": "external" }` on Cloud Run (`"interval"` on Fly.io/Render).
3. Test a bulk price update (`productVariantsBulkUpdate`), tag update (`tagsAdd`/`tagsRemove`), and Managed Billing (`POST /api/billing/subscribe` with `test: true`).
4. Run `shopify app deploy` and submit the app listing in Shopify Partners.

## 4. Shopify Embedded App Store Review Checklist
- **App Bridge (`shopify-api-key` + `app-bridge.js`):** When `SHOPIFY_API_KEY` is configured, `server/src/index.ts` dynamically injects `<meta name="shopify-api-key" ...>` and `https://cdn.shopify.com/shopifycloud/app-bridge.js` into `<head>` on `GET /` and SPA routes without modifying the static GitHub Pages build.
- **Session ID Token Verification (`HS256`):** Merchant API routes (`/api/products`, `/api/jobs*`, `/api/schedules*`, `/api/billing/subscribe`) require `Authorization: Bearer <idToken>`, validate `HS256` HMAC-SHA256 (`timingSafeEqual`), `aud`, `exp`/`nbf` (±5s skew), `dest`, and `iss`, bind the shop strictly from `verified.shop`, and return `401` with `X-Shopify-Retry-Invalid-Session-Request: 1` when missing/invalid.
- **Token Exchange:** On first authenticated embedded request for an unstored shop, the server automatically exchanges the session ID token at `POST https://<shop>/admin/oauth/access_token` (`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`) for an offline access token and persists it.
- **Frame Ancestors CSP:** `GET /` and SPA HTML routes emit `Content-Security-Policy: frame-ancestors https://<shop> https://admin.shopify.com;` for valid `?shop=` domains and `frame-ancestors 'none';` otherwise (without `X-Frame-Options`).
- **Compliance & Uninstall Webhooks:** `POST /api/webhooks/:topic` verifies `X-Shopify-Hmac-Sha256` (fail-closed when secret is empty) for `app/uninstalled`, `customers/data_request`, `customers/redact`, and `shop/redact`, purging shop records on uninstall/redact.
- **Privacy Policy URL:** Point the Shopify App Store listing Privacy Policy field to `https://<your-domain>/privacy` (served directly by `GET /privacy`).
- **Shopify Billing Verification:** Confirm `Takt Growth` / `Takt Plus` / `Takt Pro` upgrades in the Pricing tab call `POST /api/billing/subscribe` (`test: true` on dev stores) and redirect top-level (`_top`) to Shopify's `confirmationUrl`.
