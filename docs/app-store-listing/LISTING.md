# Inkbevel Price — Shopify App Store Listing Package

Submission-ready English listing copy, verified character counts, pricing table, legal/support metadata, media manifest, and Shopify App Review testing instructions for **Inkbevel Price**.

---

## 1. Core Listing Fields (Strict Character-Limit Compliance)

| Field | Value | Length | Limit | Status |
| --- | --- | ---: | ---: | --- |
| **App name** | `Inkbevel Price` | 14 | 30 | PASS |
| **Tagline (App card subtitle)** | `Edit catalog prices in bulk, run sales, and revert safely.` | 58 | 62 | PASS |
| **App introduction** | `Edit Shopify prices in bulk, run recurring flash sales, guard margins, and revert in one click.` | 95 | 100 | PASS |
| **Detailed description** | *(see verbatim text below)* | 490 | 500 | PASS |
| **Key benefit 1** | `Bulk-edit prices, compare-at anchors & charm rounding with live diff previews.` | 78 | 80 | PASS |
| **Key benefit 2** | `Schedule one-time or weekly flash sales in store timezone with auto-revert.` | 75 | 80 | PASS |
| **Key benefit 3** | `Protect profit with margin floor guardrails and 1-click snapshot rollback.` | 74 | 80 | PASS |
| **Search term 1** | `bulk price editor` | 17 | 20 | PASS |
| **Search term 2** | `flash sale scheduler` | 20 | 20 | PASS |
| **Search term 3** | `price rollback` | 14 | 20 | PASS |
| **Search term 4** | `compare at price` | 16 | 20 | PASS |
| **Search term 5** | `margin protection` | 17 | 20 | PASS |

### Detailed Description (490 / 500 chars)

```text
Inkbevel Price helps Shopify merchants run repeatable pricing operations inside Shopify Admin without risky CSV imports or theme edits. Filter products by collection, vendor, tag, inventory, or price range, preview exact variant deltas and net margin impact, and apply percentage, fixed, or charm-rounding (.99/.95) rules. Schedule store-timezone flash sales with automatic end-of-sale revert, adjust Shopify Markets price lists and unit costs, and restore any batch with 1-click snapshots.
```

### Key Benefits (3 Items, <=80 chars each)

1. `Bulk-edit prices, compare-at anchors & charm rounding with live diff previews.` (78 chars)
2. `Schedule one-time or weekly flash sales in store timezone with auto-revert.` (75 chars)
3. `Protect profit with margin floor guardrails and 1-click snapshot rollback.` (74 chars)

### Search Terms (5 Terms, <=20 chars each)

- `bulk price editor` (17 chars)
- `flash sale scheduler` (20 chars)
- `price rollback` (14 chars)
- `compare at price` (16 chars)
- `margin protection` (17 chars)

---

## 2. Categories, Languages, Contact & Legal Metadata

- **Primary category:** Store management -> Bulk editor
- **Secondary category:** Marketing and conversion -> Discounts
- **App interface languages:** English (`en`), Korean (`ko`)
- **Developer / Publisher:** Inkbevel Labs
- **Website URL:** `https://inkbevel.com`
- **Live Interactive Demo URL:** `https://inkbevel.com/demo/`
- **Privacy policy URL:** `https://inkbevel.com/privacy` *(served directly at `https://inkbevel.com/privacy` and mirrored by the app backend `/privacy` route)*
- **Terms of Service URL:** `https://inkbevel.com/terms` *(served directly at `https://inkbevel.com/terms` and mirrored by the app backend `/terms` route)*
- **Support email:** `support@inkbevel.com`
- **Works with:** Shopify Admin (Embedded App), Shopify Markets, Shopify Automatic Discounts
- **Theme impact:** Zero theme code modifications; updates catalog prices directly inside Shopify Admin.

---

## 3. Pricing Plans (Shopify Billing API)

Unlimited live price & net-margin previews plus up to 50 variants/job, 3 monthly edits, and 1 monthly rollback free forever (`trialDays: 0` on paid tiers). Paid plans support both **Monthly** and **Annual (save 30%)** billing via Shopify Billing API (`appSubscriptionCreate`). Plans match `server/src/shopify.ts` (`PLAN_LIMITS`) and `web/src/components/PlansDeployView.tsx`.

| Plan | Monthly (USD) | Annual (USD) | Trial | Key Limits & Included Features |
| --- | ---: | ---: | --- | --- |
| **Inkbevel Price Free** | `$0/mo` | `$0/yr` | None (Free forever) | Unlimited live price & net-margin previews, up to 50 variants/job, 3 monthly edits, 1 rollback/mo (1 snapshot, 7-day retention), net-margin floor guardrail (payment fees + shipping) & bulk tag editor (scheduled sales & auto discounts require a paid plan) |
| **Inkbevel Price Growth** | `$9.99/mo` | `$84/yr` (`$7.00/mo`, save 30%) | None | Up to 1,000 variants/job, unlimited monthly edits, up to 10 active flash sales with auto-revert, up to 10 automatic product discounts, 10 rollback snapshots (30-day retention, unlimited rollbacks), deterministic quick-command bar & net-margin guardrail |
| **Inkbevel Price Pro** *(Recommended)* | `$19.99/mo` | `$168/yr` (`$14.00/mo`, save 30%) | None | Up to 2,500 variants/job, unlimited monthly edits, up to 20 active flash sales with auto-revert, up to 20 automatic product discounts, weekly recurring schedules & new-product auto-sync, 15 rollback snapshots (60-day retention, unlimited rollbacks) |
| **Inkbevel Price Scale** | `$39.99/mo` | `$336/yr` (`$28.00/mo`, save 30%) | None | Up to 5,000 variants/job, unlimited monthly edits, up to 50 active flash sales with auto-revert, unlimited automatic product discounts, Shopify Markets price editor (multi-currency overrides), unit cost & net-margin editor, 25 rollback snapshots (90-day retention, unlimited rollbacks) |

---

## 4. Visual Assets Manifest

### App Icon (`1200x1200`, RGB PNG, No Alpha)

- **File:** `assets/inkbevel-price-1200.png`
- **Specs:** `1200 x 1200` px, 8-bit/color RGB PNG, non-interlaced (no transparency)
- **Brand Palette:** Deep Forest `#114232`, Warm Cream `#FAF8F4`, Emerald Accent `#4ADE80`

### Feature Image (`1600x900`, 16:9 PNG)

- **File:** `docs/app-store-listing/feature-image.png`
- **Specs:** `1600 x 900` px, 16:9 RGB PNG (Deep Forest `#114232` & Warm Cream `#FAF8F4`, zero app-pricing text, zero "Built for Shopify" badge)

### App Store Screenshots (`1600x900`, 16:9 PNG)

| # | File | Feature Highlighted | Alt Text (<=125 chars) | Alt Length |
| ---: | --- | --- | --- | ---: |
| 1 | `docs/app-store-listing/screenshots/01-bulk-price-editor.png` | Bulk Price Editor, quick command bar, filters, margin floor guardrail, live diff preview | `Inkbevel Price bulk price editor showing quick command bar, filters, margin rules, and live before/after diff table` | 115 / 125 |
| 2 | `docs/app-store-listing/screenshots/02-scheduled-flash-sales.png` | Scheduled Flash Sales (one-time & weekly recurring, store IANA timezone, auto-revert) | `Scheduled flash sales view with weekly recurring cadence, store timezone selector, and active auto-revert campaigns` | 115 / 125 |
| 3 | `docs/app-store-listing/screenshots/03-rollback-snapshots.png` | 1-Click Rollback & Job History with expandable pre-change variant snapshots | `1-Click Rollback job history showing pre-change price and compare-at snapshots with single-click restore` | 104 / 125 |
| 4 | `docs/app-store-listing/screenshots/04-markets-pricing.png` | Shopify Markets multi-currency price overrides alongside USD base prices | `Shopify Markets pricing editor displaying multi-currency EUR overrides alongside USD base prices and deltas` | 107 / 125 |
| 5 | `docs/app-store-listing/screenshots/05-auto-discounts.png` | Shopify native automatic product discounts manager (zero app-pricing text per App Store image policy) | `Shopify native automatic product discounts manager` | 50 / 125 |

---

## 5. Reviewer Instructions (Shopify App Review Team)

Copy into the **App review instructions** field during submission:

```text
No separate external account or password is required to review Inkbevel Price. The app authenticates directly inside Shopify Admin using Shopify App Bridge session tokens and OAuth token exchange (expiring offline access tokens).

Option A — Instant Interactive Sandbox (no store setup required):
1. Open https://inkbevel.com/demo/
2. The sandbox loads 67 sample variants across multiple collections, vendors, tags, and Shopify Markets.
3. Click a Quick Command preset (e.g., "Winter -20% + 25% margin") to see live before/after price deltas, compare-at anchors, and net-margin floor protection (optional payment fee and shipping deductions), then click "Apply".
4. Open "Scheduled Flash Sales", switch cadence to "Weekly recurring" or click "Simulate Start" / "Simulate End & Auto-Revert" on the sample campaign.
5. Open "1-Click Rollback", click "Inspect" to review captured pre-change prices, and click "1-Click Revert" to restore original prices.
6. Open "Markets" and "Auto Discounts" to preview multi-currency overrides and native automatic discount creation.

Option B — Live Development Store Verification:
1. Install Inkbevel Price on a Shopify development store with at least 2 active products (with unit cost populated on 1+ variant to observe margin calculation).
2. Open Inkbevel Price from Shopify Admin > Apps. Confirm the embedded UI loads cleanly without redirect loops and displays the store's live catalog.
3. Bulk Price Edit & Margin Guardrail:
   - Filter to 1–5 variants, select "Decrease by %" (e.g. 20%), set "Move current price to Compare-at", set Charm Rounding to ".99", and set Min Margin % to 25 (Clamp to floor).
   - Review the live Before -> After Diff Preview and click Apply. Verify updated variant prices and compare-at prices in Shopify Admin > Products.
4. 1-Click Rollback:
   - Switch to the "1-Click Rollback" tab, expand the job with "Inspect", and click "1-Click Revert".
   - Confirm in Shopify Admin > Products that original prices and compare-at prices are restored.
5. Billing Flow (Upgrade to Unlock Paid Features — Auto Test Mode on Dev Stores):
   - Newly installed development stores start on the Free tier (unlimited previews, up to 50 variants/job, 3 monthly edits, 1 rollback/month with 7-day retention, 0 scheduled flash sales / auto discounts).
   - Open "Plans", choose Annual or Monthly, and click any paid plan (Growth $9.99/mo or $84/yr, Pro $19.99/mo or $168/yr, or Scale $39.99/mo or $336/yr). Shopify Partner development stores automatically receive `test: true` billing charges (no real charge).
   - Approve the Shopify Billing screen and confirm immediate redirect back into Shopify Admin with the upgraded plan active right away.
6. Scheduled Flash Sale & Automatic Discounts (After Step 5 Upgrade):
   - Under "Scheduled Flash Sales", create a short flash sale window (or trigger Start/Revert) and verify price changes and automatic restoration.
   - Under "Auto Discounts", create a native automatic product discount and verify it appears under Shopify Admin > Discounts.
7. Privacy & Compliance Webhooks:
   - Inkbevel Price does not collect, process, or store customer personal data (PII).
   - Mandatory compliance webhooks (customers/data_request, customers/redact, shop/redact) and app/uninstalled are registered and HMAC-SHA256 verified. Uninstalling deletes all stored shop tokens, schedules, and snapshots.

Support contact for reviewers: support@inkbevel.com
```
