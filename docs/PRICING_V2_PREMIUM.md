# Inkbevel Bulk Editor — Pricing v2 Premium Proposal

> **Proposal — do not apply to billing code until after Shopify 1.2.3 approval.**
> Live v1 billing tiers (`$0 Free / $9.99 Growth / $19.99 Pro / $39.99 Scale` in `server/src/shopify.ts` and `web/src/components/PlansDeployView.tsx`) remain strictly untouched until App Store review for `1.2.3` (`takt-00028-5bc`) completes.

---

## 1. Strategic Positioning: Why Shift From `$9.99–$39.99` to `$19–$119`

Commodity Shopify bulk price editors compete in a race-to-the-bottom `$9–$19/mo` band where reaching meaningful MRR requires hundreds of high-churn small stores. Inkbevel's four exclusive profit-protection & compliance moats solve high-stakes revenue leaks (margin-negative discount stacks, cross-border VAT/FX margin erosion, silent cost drift, and EU Omnibus 30-day compliance fines) where a single prevented mistake pays for a full year of software.

### Target Revenue Model (월 500만 원 / `$3,600/mo` Net Goal)

| Scenario | Blended ARPU | Paid Stores Needed for `$3,600/mo` (~₩5,000,000/mo) | Support & Churn Profile |
|---|---|---|---|
| **Baseline Commodity v1** (`$9.99 / $19.99 / $39.99`) | `~$15 / mo` | **~240 paid stores** | High ticket volume, price-sensitive small catalogs, high churn after one-off sales |
| **Premium Margin-Guard v2** (`$19 / $49 / $119`) | **`~$65 / mo`** | **`~56 paid stores`** | Mid-market DTC & multi-market brands, sticky always-on guard + compliance workflows |

#### Illustrative Paid Mix at `56` Stores (`~$65` Blended ARPU)
- **20 stores × Core (`$19/mo`)** = `$380/mo`
- **22 stores × Pro Guard (`$49/mo`)** = `$1,078/mo`
- **14 stores × Scale Plus (`$119/mo`)** = `$1,666/mo`
- **Annual prepay + Scale Plus expansion mix** (or **15 Core + 23 Pro Guard + 18 Scale Plus** = `$285 + $1,127 + $2,142 = $3,554/mo`, `56` stores, `$63.5` ARPU; **14 Core + 23 Pro Guard + 19 Scale Plus** = `$3,654/mo`, `56` stores, **`$65.25` ARPU**).
- Note: Shopify App Store waives revenue share (`0%`) on the first `$1,000,000` in lifetime gross app revenue (after registration in Shopify Partners), so `$3,600/mo` gross maps nearly 1:1 to net revenue minus standard payment processing.

---

## 2. Proposed v2 Tier & Feature-Gating Matrix

| Capability | Free Audit (`$0/mo`) | Core (`$19/mo` · `$180/yr`) | Pro Guard (`$49/mo` · `$468/yr`) | Scale Plus (`$119/mo` · `$1,140/yr`) |
|---|---|---|---|---|
| **Target Merchant** | Evaluation & instant margin audit | Single-market DTC stores | Promo-heavy & EU/multi-discount brands | Global Shopify Markets & high-SKU brands |
| **Variants per bulk job** | 50 | 1,000 | 5,000 | 25,000 |
| **Monthly bulk jobs** | 3 / month | Unlimited | Unlimited | Unlimited |
| **1-Click Rollback & Retention** | 1 revert/mo · 7 days | Unlimited · 30 days | Unlimited · 60 days | Unlimited · 90 days |
| **Bulk Price, Compare-At, Charm Rounding & Tags** | Included | Included | Included | Included |
| **CSV Bulk Import & Catalog / Inventory Editors** (PR #46) | Preview only | Included | Included | Included |
| **Scheduled Flash Sales & Auto-Revert** | — | Up to 10 active | Up to 25 active + Weekly recurring + New-product sync | Up to 100 active + Weekly + New-product sync |
| **Native Automatic Discounts** | — | Up to 10 | Up to 25 | Unlimited |
| **Moat #1: Discount-Stacking Worst-Case Simulator & Loss-SKU Audit** | **Full free audit & preview** (lead magnet) | Full simulator | Full simulator + 1-click floor fix | Full simulator + 1-click floor fix |
| **Moat #2: EU Omnibus 30-Day Prior-Price Ledger** | Preview / warning | — | **Full ledger + compliance validation** | **Full ledger + CSV audit export** |
| **Moat #3: Global Markets VAT · FX · Shipping Margin Lock** | **Preview only** (all markets) | Preview only | **Apply (up to 2 markets)** | **Apply (unlimited markets + unit cost editor)** |
| **Moat #4: Always-On Margin Drift Monitor & HTTPS Webhooks** | Manual check only (no cron/webhook) | Daily manual check | **24h / 12h scheduled monitor + HTTPS webhook** | **6h / 12h / 24h scheduled monitor + HTTPS webhook** |

---

## 3. Free Audit Funnel & Upgrade Triggers

1. **Zero-Friction Value in Free Audit (`$0/mo`):**
   - Merchants install once and immediately run **Loss-SKU / Discount-Stacking Audit** (Moat #1) and **Markets VAT · FX · Shipping Margin Lock Preview** (Moat #3) on their real catalog with zero paywall friction.
   - Showing concrete dollar losses (`e.g., 14 SKUs lose up to -$8.40/unit when stacked or shipped to EU VAT 20%`) creates immediate ROI justification for `$49/mo` or `$119/mo`.
2. **Natural Plan Triggers:**
   - **Core (`$19/mo`):** Unlocks unlimited edits, scheduled flash sales, CSV bulk import, and unlimited 30-day rollbacks.
   - **Pro Guard (`$49/mo`):** Unlocks recurring weekly sales, EU Omnibus 30-day ledger, always-on scheduled Margin Drift alerts + HTTPS webhooks (Slack/Make/Zapier/custom), and Markets Margin Lock apply.
   - **Scale Plus (`$119/mo`):** Unlocks 25,000-variant jobs, unlimited Shopify Markets Margin Lock, bulk unit-cost (COGS) editing, 6-hour rapid Margin Drift cadence, and 90-day rollback history.

---

## 4. Implementation & Grandfathering Plan (Post-`1.2.3` Approval Only)

1. **Do not modify live v1 pricing until `1.2.3` is approved.**
2. **Existing v1 Subscribers:** Honor legacy `$9.99 / $19.99 / $39.99` subscriptions via `normalizePlan` mapping (`growth -> core`, `pro -> pro_guard`, `scale -> scale_plus`) or explicit grandfathering flag so active merchants are never unexpectedly repriced.
3. **Shopify Billing API Rollout:** Update `PLAN_LIMITS` in `server/src/shopify.ts`, `PlansDeployView.tsx`, and `site/` pricing tables in a single coordinated post-approval PR using `replacementBehavior: APPLY_IMMEDIATELY` and existing `appSubscriptionCancel` downgrade flow.
4. **Validation Before Launch:** Confirm Shopify Partner test-store upgrade/downgrade cycle across all 4 tiers (`Free Audit ↔ Core ↔ Pro Guard ↔ Scale Plus`) and update Shopify App Store listing pricing cards to match.
