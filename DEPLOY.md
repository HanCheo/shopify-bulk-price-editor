# Deploying PricePulse to Shopify App Store

PricePulse ships with `shopify.app.toml`, `Dockerfile`, `fly.toml`, `render.yaml`, and `server/schema.sql` so you can deploy in three steps.

## 1. Create the App in Shopify Partners
1. Open **Shopify Partners -> Apps -> Create app** (manually).
2. Copy the **Client ID** (`SHOPIFY_API_KEY`) and **Client Secret** (`SHOPIFY_API_SECRET`).
3. Update `shopify.app.toml` with your `client_id` and production `application_url` / `redirect_urls` (`https://<your-domain>/api/auth/callback`).
4. Required scopes: `read_products,write_products`. Compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`, `app/uninstalled`) are pre-wired in `server/src/index.ts`.

## 2. Deploy Backend + PostgreSQL (Fly.io or Render)
**Option A — Fly.io:**
```sh
fly launch --copy-config --no-deploy
fly postgres create --name pricepulse-db
fly postgres attach pricepulse-db
fly secrets set SHOPIFY_API_KEY=... SHOPIFY_API_SECRET=... HOST=https://<app>.fly.dev
fly deploy
```

**Option B — Render Blueprint:**
1. Connect this repository in Render using `render.yaml`.
2. Fill `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, and `HOST` in the Render dashboard.
3. Render automatically provisions PostgreSQL (`pricepulse-db`) and `server/src/store.ts` applies `server/schema.sql` on boot.

## 3. Install, Verify Billing, and Submit
1. Visit `https://<your-domain>/api/auth?shop=<your-dev-store>.myshopify.com` to complete OAuth install.
2. Verify `GET /health` returns `{ "ok": true, "mode": "postgres" }`.
3. Test a bulk price update (`productVariantsBulkUpdate`), tag update (`tagsAdd`/`tagsRemove`), and Managed Billing (`POST /api/billing/subscribe` with `test: true`).
4. Run `shopify app deploy` and submit the app listing in Shopify Partners.
