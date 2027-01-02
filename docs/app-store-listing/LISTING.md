# Inkbevel Bulk Editor — Shopify App Store Listing Package

Submission-ready English listing copy, verified character counts, pricing table, legal/support metadata, media manifest, and Shopify App Review testing instructions for **Inkbevel Bulk Editor**.

---

## 1. Core Listing Fields (Strict Character-Limit Compliance)

| Field | Value | Length | Limit | Status |
| --- | --- | ---: | ---: | --- |
| **App name** | `Inkbevel Bulk Editor` | 20 | 30 | PASS |
| **Tagline (App card subtitle)** | `Bulk-edit prices, tags & sales with 1-click rollback.` | 53 | 62 | PASS |
| **App introduction** | `Bulk-edit Shopify prices, tags, unit costs & Markets, run flash sales, and revert in one click.` | 95 | 100 | PASS |
| **Detailed description** | *(see verbatim text below)* | 491 | 500 | PASS |
| **Key benefit 1** | `Bulk-edit prices, compare-at, tags & unit costs with live diff previews.` | 72 | 80 | PASS |
| **Key benefit 2** | `Schedule store-timezone flash sales with auto-revert and automatic discounts.` | 77 | 80 | PASS |
| **Key benefit 3** | `Protect net margins with floor guardrails, Markets pricing & 1-click rollback.` | 78 | 80 | PASS |
| **Search term 1** | `bulk editor` | 11 | 20 | PASS |
| **Search term 2** | `bulk price editor` | 17 | 20 | PASS |
| **Search term 3** | `bulk tag editor` | 15 | 20 | PASS |
| **Search term 4** | `flash sale scheduler` | 20 | 20 | PASS |
| **Search term 5** | `price rollback` | 14 | 20 | PASS |

### Detailed Description (491 / 500 chars)

```text
Inkbevel Bulk Editor helps Shopify merchants bulk-edit prices, compare-at prices, product tags, unit costs, and Shopify Markets prices inside Shopify Admin without theme edits. Filter products by collection, vendor, tag, inventory, or price range, preview exact variant deltas and net-margin floor guardrails, and apply percentage, fixed, or charm-rounding (.99/.95) rules. Schedule store-timezone flash sales with auto-revert, manage automatic discounts, and restore any batch in one click.
```

### Key Benefits (3 Items, <=80 chars each)

1. `Bulk-edit prices, compare-at, tags & unit costs with live diff previews.` (72 chars)
2. `Schedule store-timezone flash sales with auto-revert and automatic discounts.` (77 chars)
3. `Protect net margins with floor guardrails, Markets pricing & 1-click rollback.` (78 chars)

### Search Terms (5 Terms, <=20 chars each)

- `bulk editor` (11 chars)
- `bulk price editor` (17 chars)
- `bulk tag editor` (15 chars)
- `flash sale scheduler` (20 chars)
- `price rollback` (14 chars)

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
- **Theme impact:** Zero theme code modifications; updates catalog prices, tags, unit costs, and Markets prices directly inside Shopify Admin.

---

## 3. Pricing Plans (Shopify Billing API)

Unlimited live price & net-margin previews plus up to 50 variants/job, 3 monthly edits, and 1 monthly rollback free forever (`trialDays: 0` on paid tiers). Paid plans support both **Monthly** and **Annual (save 30%)** billing via Shopify Billing API (`appSubscriptionCreate`). Plans match `server/src/shopify.ts` (`PLAN_LIMITS`) and `web/src/components/PlansDeployView.tsx`.

| Plan | Monthly (USD) | Annual (USD) | Trial | Key Limits & Included Features |
| --- | ---: | ---: | --- | --- |
| **Inkbevel Bulk Editor Free** | `$0/mo` | `$0/yr` | None (Free forever) | Unlimited live price & net-margin previews, up to 50 variants/job, 3 monthly edits, 1 rollback/mo (1 snapshot, 7-day retention), net-margin floor guardrail (payment fees + shipping) & bulk tag editor (0 scheduled sales / 0 auto discounts) |
| **Inkbevel Bulk Editor Growth** | `$9.99/mo` | `$84/yr` (`$7.00/mo`, save 30%) | None | Up to 1,000 variants/job, unlimited monthly edits, up to 10 active flash sales with auto-revert, up to 10 automatic product discounts, 10 rollback snapshots (30-day retention, unlimited rollbacks), saved rule presets & net-margin guardrail |
| **Inkbevel Bulk Editor Pro** *(Recommended)* | `$19.99/mo` | `$168/yr` (`$14.00/mo`, save 30%) | None | Up to 2,500 variants/job, unlimited monthly edits, up to 20 active flash sales with auto-revert, up to 20 automatic product discounts, weekly recurring schedules & new-product auto-sync, 15 rollback snapshots (60-day retention, unlimited rollbacks) |
| **Inkbevel Bulk Editor Scale** | `$39.99/mo` | `$336/yr` (`$28.00/mo`, save 30%) | None | Up to 5,000 variants/job, unlimited monthly edits, up to 50 active flash sales with auto-revert, unlimited automatic product discounts, Shopify Markets multi-currency price editor, bulk unit cost & net-margin editor, 25 rollback snapshots (90-day retention, unlimited rollbacks) |

### Pricing Card Feature Bullets (4 per Plan)

**Inkbevel Bulk Editor Free (`$0/mo`, `0` trial):**
- Unlimited live price & net-margin previews
- Up to 50 variants/job & 3 monthly edits
- 1 rollback/mo (1 snapshot, 7-day retention)
- Net-margin floor guardrail & bulk tag editor

**Inkbevel Bulk Editor Growth (`$9.99/mo` or `$84/yr`, `0` trial):**
- Up to 1,000 variants/job & unlimited monthly edits
- Up to 10 active flash sales with auto-revert
- Up to 10 automatic product discounts
- 10 rollback snapshots (30-day retention) & saved presets

**Inkbevel Bulk Editor Pro (`$19.99/mo` or `$168/yr`, `0` trial):**
- Up to 2,500 variants/job & unlimited monthly edits
- Up to 20 flash sales & 20 automatic product discounts
- Weekly recurring schedules & new-product auto-sync
- 15 rollback snapshots (60-day retention, unlimited rollbacks)

**Inkbevel Bulk Editor Scale (`$39.99/mo` or `$336/yr`, `0` trial):**
- Up to 5,000 variants/job & unlimited monthly edits
- Up to 50 flash sales & unlimited automatic discounts
- Shopify Markets multi-currency & unit cost editor
- 25 rollback snapshots (90-day retention, unlimited rollbacks)

---

## 4. Visual Assets Manifest

### App Icon (`1200x1200`, RGB PNG, No Alpha)

- **File:** `assets/inkbevel-price-1200.png`
- **Specs:** `1200 x 1200` px, 8-bit/color RGB PNG, non-interlaced (no transparency)
- **Brand Palette:** Deep Forest `#114232`, Warm Cream `#FAF8F4`, Fresh Mint `#4ADE80`

### Feature Image (`1600x900`, 16:9 8-bit RGB PNG)

- **File:** `docs/app-store-listing/feature-image.png`
- **Specs:** `1600 x 900` px, 16:9 8-bit RGB PNG (no alpha, Deep Forest `#114232` + Warm Cream `#FAF8F4` + Fresh Mint `#4ADE80`, flat vector aesthetic, zero gradients/shadows, zero app-pricing text, zero "Built for Shopify" badge)
- **Alt Text (<=64 chars):** `Inkbevel Bulk Editor previewing bulk price edits and rollback` (61 / 64)

### App Store Screenshots (`1600x900`, 16:9 8-bit RGB PNG)

| # | File | Feature Highlighted | Alt Text (<=64 chars) | Alt Length |
| ---: | --- | --- | --- | ---: |
| 1 | `docs/app-store-listing/screenshots/01-bulk-price-editor.png` | Bulk Price & Tag Editor, filters, saved rule presets, margin floor guardrail, live diff preview | `Bulk price and tag editor with margin rules and live diff` | 57 / 64 |
| 2 | `docs/app-store-listing/screenshots/02-scheduled-flash-sales.png` | Scheduled Flash Sales (one-time & weekly recurring, store IANA timezone, auto-revert) | `Scheduled flash sales with store timezone and auto-revert` | 57 / 64 |
| 3 | `docs/app-store-listing/screenshots/03-rollback-snapshots.png` | 1-Click Rollback & Job History with expandable pre-change variant snapshots | `1-Click Rollback job history with pre-change price snapshots` | 60 / 64 |
| 4 | `docs/app-store-listing/screenshots/04-markets-pricing.png` | Shopify Markets multi-currency price overrides alongside USD base prices | `Shopify Markets multi-currency pricing editor with EUR rates` | 60 / 64 |
| 5 | `docs/app-store-listing/screenshots/05-auto-discounts.png` | Shopify native automatic product discounts manager (zero app-pricing text per App Store image policy) | `Native Shopify automatic product discounts manager` | 50 / 64 |

---

## 5. Reviewer Instructions (Shopify App Review Team)

Copy into the **App review instructions** field during submission:

```text
No separate external account or password is required to review Inkbevel Bulk Editor. The app authenticates directly inside Shopify Admin using Shopify App Bridge session tokens and OAuth token exchange (expiring offline access tokens).

Option A — Instant Interactive Sandbox (no store setup required):
1. Open https://inkbevel.com/demo/
2. The sandbox loads 67 sample variants across multiple collections, vendors, tags, and Shopify Markets.
3. Filter products by collection, vendor, tag, inventory, or price range, configure a Pricing Rule (e.g., Decrease by 20%, Move current price to Compare-at, Round to .99, Min 25% margin floor with optional payment fee and shipping deductions) or choose a preset from "Presets & Recent", inspect live before/after deltas, and click "Apply".
4. Open "Scheduled Flash Sales", switch cadence to "Weekly recurring" or click "Simulate Start" / "Simulate End & Auto-Revert" on the sample campaign.
5. Open "1-Click Rollback", click "Inspect" to review captured pre-change prices, and click "1-Click Revert" to restore original prices.
6. Open "Markets", "Auto Discounts", and "Bulk Tag Editor" to preview multi-currency overrides, native automatic discount creation, and bulk tag updates.

Option B — Live Development Store Verification:
1. Install Inkbevel Bulk Editor on a Shopify development store with at least 2 active products (with unit cost populated on 1+ variant to observe margin calculation).
2. Open Inkbevel Bulk Editor from Shopify Admin > Apps. Confirm the embedded UI loads cleanly without redirect loops and displays the store's live catalog.
3. Bulk Price & Tag Edit with Margin Guardrail:
   - Filter to 1–5 variants, select "Decrease by %" (e.g. 20%), set "Move current price to Compare-at", set Charm Rounding to ".99", and set Min Margin % to 25 (Clamp to floor). Optionally enable "Also update product tags".
   - Review the live Before -> After Diff Preview and click Apply. Verify updated variant prices, compare-at prices, and tags in Shopify Admin > Products.
4. 1-Click Rollback:
   - Switch to the "1-Click Rollback" tab, expand the job with "Inspect", and click "1-Click Revert".
   - Confirm in Shopify Admin > Products that original prices, compare-at prices, and tags are restored.
5. Billing Flow (Upgrade to Unlock Paid Features — Auto Test Mode on Dev Stores):
   - Newly installed development stores start on the Free tier (unlimited previews, up to 50 variants/job, 3 monthly edits, 1 rollback/month with 7-day retention, 0 scheduled flash sales / 0 auto discounts).
   - Open "Plans", choose Annual or Monthly, and click any paid plan (Growth $9.99/mo or $84/yr, Pro $19.99/mo or $168/yr, or Scale $39.99/mo or $336/yr). Shopify Partner development stores automatically receive `test: true` billing charges (no real charge).
   - Approve the Shopify Billing screen and confirm immediate redirect back into Shopify Admin with the upgraded plan active right away.
6. Scheduled Flash Sale & Automatic Discounts (After Step 5 Upgrade):
   - Under "Scheduled Flash Sales", create a short flash sale window (or trigger Start/Revert) and verify price changes and automatic restoration.
   - Under "Auto Discounts", create a native automatic product discount and verify it appears under Shopify Admin > Discounts.
7. Privacy & Compliance Webhooks:
   - Inkbevel Bulk Editor does not collect, process, or store customer personal data (PII).
   - Mandatory compliance webhooks (customers/data_request, customers/redact, shop/redact) and app/uninstalled are registered and HMAC-SHA256 verified. Uninstalling deletes all stored shop tokens, schedules, and snapshots.

Support contact for reviewers: support@inkbevel.com
```
