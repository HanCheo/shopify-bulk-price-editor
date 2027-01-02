# First-20-Reviews Founder Playbook (Draft Only)

> **Status:** Draft kit for manual founder review and publishing. Never auto-post or incentivize reviews.

## Goal & Guardrails
- Earn the first 20 authentic, policy-compliant Shopify App Store reviews for **Inkbevel Bulk Editor**.
- Lead every public touchpoint with genuine utility: the free, zero-login [Shopify Net-Margin & Flash Sale Break-Even Calculator](https://inkbevel.com/margin-calculator/).
- Disclose affiliation transparently ("I built this") in every community post.
- Follow Shopify's App Store review policy strictly: **zero** discounts, credits, extended trials, gift cards, or conditional gating in exchange for reviews.

---

## 1. Draft Community Posts (Value-First, Non-Spammy)

### A. Shopify Community (Merchants / Store Feedback / Marketing & Pricing)
**Title:** Free tool: check real net margin & break-even ROAS before running a Shopify flash sale

**Body:**
> One pattern I kept seeing with Shopify promos is stores running a flat 20-30% off sale based on gross margin, then realizing after the weekend that Shopify Payments fees (2.9% + $0.30) and shipping ate most of the profit, or pushed paid ads below break-even ROAS.
>
> I put together a free, no-login browser calculator to sanity-check unit economics before discounting:
> https://inkbevel.com/margin-calculator/
>
> You plug in retail price, COGS, payment fee %, fixed fee, shipping cost, planned discount %, and your target net margin floor. It calculates:
> - Real net profit & net margin after fees and shipping
> - Maximum safe discount % before breaching your margin floor
> - Break-even ROAS (and max CPA) for paid ads
> - A clickable discount sensitivity table (0% to 40% off)
>
> Full disclosure: I built this alongside Inkbevel Bulk Editor, a profit-safe pricing and margin operations console for Shopify (SKU-level live profit diff previews, net-margin floor guardrails, atomic auto-revert flash sales, and 1-click snapshot rollback), but the calculator is completely standalone, runs locally in your browser, and requires no signup or store connection.
>
> If there are other cost inputs you routinely factor into flash sales (packaging, marketplace fees, return rate allowance), let me know and I will add them.

---

### B. Reddit (`r/shopify`)
*(Note: Check current `r/shopify` weekly promo / self-promotion thread rules before posting; if direct tool posts are restricted to a weekly thread, post there instead of the main feed.)*

**Title:** Built a free zero-login Shopify flash sale net-margin & break-even ROAS calculator (no email gate)

**Body:**
> Quick utility for anyone planning weekend or seasonal discounts:
> https://inkbevel.com/margin-calculator/
>
> Why I built it: gross margin makes a 25% or 30% discount look healthy on paper, especially on sub-$60 AOV items. Once you subtract 2.9% + $0.30 processing and $5-$8 shipping, the actual net margin drops sharply and break-even ROAS jumps much faster than expected.
>
> Example: on a $49 item with $24 COGS and $7 shipping, a 30% flash sale drops net margin to 5.8% (break-even ROAS 17.1x) even though gross margin still looks like 30%. The calculator flags that immediately and tells you the exact max safe discount (17.2% off) to hold a 20% net margin floor.
>
> - Runs 100% client-side, no login, no email capture
> - Interactive discount slider + 0%-40% sensitivity table
>
> Disclosure: I built Inkbevel Bulk Editor (a profit-safe Shopify pricing and margin operations console), so there is a link to our live sandbox at the bottom, though the calculator itself is completely free to use. Happy to hear what extra fee presets (Shopify Plus rates, international card fees, packaging) would make it more useful.

---

### C. X / Twitter (Short Launch Post + Follow-Up Reply)
**Post 1:**
> Running a 25% off Shopify flash sale off gross margin alone is one of the easiest ways to lose money on paid traffic.
>
> Example: $49 item, $24 COGS, $7 shipping, 2.9% + $0.30 fee.
> At 30% off, gross margin still reads 30% -- but real net margin is 5.8% (17.1x break-even ROAS).
>
> Built a free, zero-login net-margin & max-safe-discount calculator:
> https://inkbevel.com/margin-calculator/

**Reply (optional, 1-2 hours later):**
> Built this while building Inkbevel Bulk Editor -- a profit-safe Shopify pricing and margin operations console (net-margin floor guardrails, SKU-level live profit diff previews, atomic auto-revert flash sales, 1-click snapshot rollback).
>
> If you want to test bulk price diffs on sample SKUs without installing anything, the interactive sandbox is live too:
> https://inkbevel.com/demo/

---

## 2. Ethical In-App Review Ask Timing Checklist

Use this checklist before enabling or updating any in-app review prompt so Inkbevel stays 100% compliant with Shopify App Store policies:

### Policy Compliance (Non-Negotiable)
- [ ] **No incentives of any kind:** Never offer plan credits, free months, higher variant limits, or support priority in exchange for a review.
- [ ] **No review gating:** Never ask "Are you happy?" first and hide the App Store review link from dissatisfied merchants. Every prompted merchant sees the same neutral review option alongside a support link.
- [ ] **Neutral wording:** Ask for honest feedback ("Share your honest feedback on the Shopify App Store"), never "Leave us a 5-star review".
- [ ] **Native & dismissible:** Prefer Shopify App Bridge's standard review modal/banner pattern with clear "Not now" / "Don't ask again" controls.

### High-Value Trigger Moments (Ask Only After Proven Value)
Trigger the prompt **only after at least one** real operational win is completed cleanly (zero errors):
- [ ] Merchant completes their **first successful 1-Click Rollback** and prices are restored cleanly.
- [ ] Merchant completes their **first scheduled flash sale auto-revert** cycle end-to-end.
- [ ] Merchant completes **3+ error-free bulk price batches** across at least 7 days of active usage.

### Suppression & Anti-Annoyance Rules
- [ ] **Never ask during onboarding** or before a live catalog edit has succeeded.
- [ ] **Never ask after an error, failed batch, rate-limit retry, or billing downgrade.**
- [ ] **Frequency cap:** Maximum 1 prompt per shop every 90 days; stop permanently once the merchant clicks "Already reviewed" or "Don't ask again".
- [ ] **Support first:** Pair every review prompt with a visible `support@inkbevel.com` link so merchants with issues get fast help immediately.

---

## 3. First-20-Reviews Cadence (Manual Founder Routine)
1. **Weeks 1-2 (Distribution):** Publish the drafted Shopify Community post, one `r/shopify` post (following sub rules), and one X post linking to `/margin-calculator/`. Answer every merchant reply personally within 12 hours.
2. **Weeks 2-4 (Personal Support Loop):** Whenever a Free or Growth merchant emails `support@inkbevel.com` and you resolve their workflow issue, include one neutral closing line after confirmation of fix: *"If Inkbevel has been helpful for your store, an honest review on the Shopify App Store helps other merchants find us."*
3. **Ongoing (Product Loop):** Let the ethical post-rollback / post-flash-sale prompt run quietly with the 90-day cap. Track review count, common praise themes, and requested features weekly to guide the next release.
