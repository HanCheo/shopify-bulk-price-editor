# Inkbevel Bulk Editor

Unified Shopify Embedded App (**Inkbevel Bulk Editor**) by [Inkbevel Labs](https://inkbevel.com) for **Bulk Price & Compare-At Editing**, **Bulk Tag Editing**, **Unit Cost & Shopify Markets Pricing**, **Margin Floor Guardrails**, **Scheduled Flash Sales with Auto-Revert**, **Automatic Discounts**, and **1-Click Rollback**.

Support: `support@inkbevel.com`

**Homepage & Live Interactive Sandbox:** https://inkbevel.com/ · https://inkbevel.com/demo/

## Key Capabilities
- **Bulk Price & Compare-At Editor:** Filter by collection, vendor, tag, price range, or search query; apply `%`/`$`/fixed rules, compare-at strike-through pricing, charm rounding (`.99`, `.95`, `.00`), and unit cost updates with a live before/after diff table.
- **Net-Margin Floor Guardrail:** Lock a minimum gross or net margin % (factoring in optional payment processing fees `% + fixed` and per-unit shipping cost) with `Skip SKU` or `Clamp to Floor Price` to prevent unintended negative-margin discounts.
- **Saved Rule Presets & Recent Jobs:** Reuse saved pricing rules and reload recent jobs directly into the editor with live before/after diff previews.
- **Shopify Markets & Automatic Discounts:** Override multi-currency Shopify Markets fixed prices and create native Shopify automatic product discounts from the same embedded console.
- **Scheduled Flash Sales:** Queue timed price campaigns with pre-sale snapshots and automatic end-of-sale rollback (`setInterval` scheduler on server, plus interactive simulation controls in the sandbox).
- **1-Click Rollback & Job History:** Every bulk price, flash sale, and tag job captures an immutable pre-change snapshot for single-click restoration.
- **Bulk Tag Editor:** Add, remove, or replace product tags with live diff preview and rollback support.

## Architecture
- `web/` — Vite + React + TypeScript Merchant Operations Console (auto-runs in Interactive Sandbox mode with `localStorage` persistence when `VITE_API_BASE_URL` is unset).
- `server/` — Node.js + Express + TypeScript backend featuring Shopify OAuth & webhook HMAC verification, Admin GraphQL (`2026-01`) bulk mutations (`productVariantsBulkUpdate`, `tagsAdd`, `tagsRemove`, `appSubscriptionCreate`), PostgreSQL (`schema.sql`) / local JSON persistence, and dual-mode flash-sale scheduler (60s `setInterval` or external `POST /api/cron/tick` for scale-to-zero).

## Local Development

```sh
# 1. Start the backend (uses server/data/store.json when DATABASE_URL is unset)
cd server
npm install
npm run dev

# 2. Start the frontend in a second terminal
cd web
npm install
VITE_API_BASE_URL=http://localhost:3000 npm run dev
```

## Production Deployment
See [DEPLOY.md](./DEPLOY.md) for connecting Shopify Partners and deploying:
1. **Option 1 (`$0/mo` start):** GCP Cloud Run (`us-east4`, Northern Virginia, Tier 1 free tier) + Cloud Scheduler + Supabase or Neon Free PostgreSQL (`us-east-1`) — via [Terraform (`infra/terraform/`)](./infra/terraform/README.md) or `./scripts/deploy-cloudrun.sh`.
2. **Option 2:** Fly.io + Fly Postgres.
3. **Option 3:** Render Blueprint (`render.yaml`).
