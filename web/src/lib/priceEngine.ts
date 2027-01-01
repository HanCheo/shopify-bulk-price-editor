import type {
  CharmRounding,
  CreateAutoDiscountInput,
  FilterSpec,
  MarketCatalogInfo,
  MarketPriceRule,
  NetCostAssumptions,
  PriceRule,
  ProductVariant,
  SnapshotItem,
  TagRule,
} from '../types';

export function roundMoney(value: number): number {
  return Math.max(0.01, Math.round(value * 100) / 100);
}

export function applyCharmRounding(price: number, rounding: CharmRounding): number {
  if (rounding === 'none') return roundMoney(price);
  const whole = Math.max(0, Math.floor(price));
  if (rounding === '99') {
    return roundMoney(whole === 0 ? 0.99 : whole - 0.01 + (price >= whole + 0.5 ? 1 : 0));
  }
  if (rounding === '95') {
    return roundMoney(whole === 0 ? 0.95 : whole - 0.05 + (price >= whole + 0.5 ? 1 : 0));
  }
  return roundMoney(Math.max(1, Math.round(price)));
}

function parseOptNum(value: number | string | undefined): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) ? num : null;
}

export function filterVariants(
  variants: ProductVariant[],
  filter: FilterSpec & { variantIds?: string[] },
): ProductVariant[] {
  const q = (filter.search ?? '').trim().toLowerCase();
  const minP = parseOptNum(filter.minPrice);
  const maxP = parseOptNum(filter.maxPrice);
  const minInv = parseOptNum(filter.minInventory);
  const maxInv = parseOptNum(filter.maxInventory);
  const minMargin = parseOptNum(filter.minMarginPct);
  const maxMargin = parseOptNum(filter.maxMarginPct);
  const multiTags = (filter.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const excludeTag = (filter.excludeTag ?? '').trim();
  const variantIdSet =
    filter.variantIds && filter.variantIds.length > 0 ? new Set(filter.variantIds) : null;

  return variants.filter((v) => {
    if (variantIdSet && !variantIdSet.has(v.id)) return false;
    if (filter.vendor && v.vendor !== filter.vendor) return false;
    if (filter.productType && v.productType !== filter.productType) return false;
    if (filter.status && v.status !== filter.status) return false;
    if (minP !== null && v.price < minP) return false;
    if (maxP !== null && v.price > maxP) return false;
    if (minInv !== null && (v.inventoryQuantity === undefined || v.inventoryQuantity < minInv)) {
      return false;
    }
    if (maxInv !== null && (v.inventoryQuantity === undefined || v.inventoryQuantity > maxInv)) {
      return false;
    }
    if (filter.hasCompareAt === 'yes' && (v.compareAtPrice === null || v.compareAtPrice <= 0)) {
      return false;
    }
    if (filter.hasCompareAt === 'no' && v.compareAtPrice !== null && v.compareAtPrice > 0) {
      return false;
    }
    if (minMargin !== null || maxMargin !== null) {
      const marginPct = calcMarginPct(v.price, v.unitCost);
      if (marginPct === null) return false;
      if (minMargin !== null && marginPct < minMargin) return false;
      if (maxMargin !== null && marginPct > maxMargin) return false;
    }
    if (filter.collection && !v.collections.includes(filter.collection)) return false;
    if (filter.tag && !v.tags.includes(filter.tag)) return false;
    if (multiTags.length > 0) {
      const match =
        filter.tagMatchMode === 'all'
          ? multiTags.every((t) => v.tags.includes(t))
          : multiTags.some((t) => v.tags.includes(t));
      if (!match) return false;
    }
    if (excludeTag && v.tags.includes(excludeTag)) return false;
    if (q) {
      const hay = `${v.productTitle} ${v.variantTitle} ${v.sku} ${v.vendor} ${v.tags.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function normalizeNetCosts(costs?: NetCostAssumptions): {
  paymentFeePct: number;
  paymentFeeFixed: number;
  shippingCost: number;
} {
  const feePct = Number.isFinite(costs?.paymentFeePct)
    ? Math.max(0, Math.min(95, Number(costs?.paymentFeePct)))
    : 0;
  const feeFixed = Number.isFinite(costs?.paymentFeeFixed)
    ? Math.max(0, Number(costs?.paymentFeeFixed))
    : 0;
  const ship = Number.isFinite(costs?.shippingCost)
    ? Math.max(0, Number(costs?.shippingCost))
    : 0;
  return { paymentFeePct: feePct, paymentFeeFixed: feeFixed, shippingCost: ship };
}

export function hasNetCosts(costs?: NetCostAssumptions): boolean {
  const c = normalizeNetCosts(costs);
  return c.paymentFeePct > 0 || c.paymentFeeFixed > 0 || c.shippingCost > 0;
}

export function computeFloorPrice(
  unitCost: number | null,
  marginFloorPct: number | null,
  costs?: NetCostAssumptions,
): number | null {
  if (
    unitCost === null ||
    !Number.isFinite(unitCost) ||
    marginFloorPct === null ||
    !Number.isFinite(marginFloorPct) ||
    marginFloorPct <= 0 ||
    marginFloorPct >= 99
  ) {
    return null;
  }
  const { paymentFeePct, paymentFeeFixed, shippingCost } = normalizeNetCosts(costs);
  const denom = 1 - (marginFloorPct + paymentFeePct) / 100;
  if (denom <= 0.01) return null;
  const raw = (unitCost + shippingCost + paymentFeeFixed) / denom;
  return Math.max(0.01, Math.ceil((raw - 1e-9) * 100) / 100);
}

export function computePriceChange(variant: ProductVariant, rule: PriceRule): SnapshotItem {
  const val = Number.isFinite(rule.value) ? rule.value : 0;
  let rawPrice = variant.price;
  switch (rule.op) {
    case 'keep':
      rawPrice = variant.price;
      break;
    case 'decrease_pct':
      rawPrice = variant.price * (1 - val / 100);
      break;
    case 'increase_pct':
      rawPrice = variant.price * (1 + val / 100);
      break;
    case 'decrease_amt':
      rawPrice = variant.price - val;
      break;
    case 'increase_amt':
      rawPrice = variant.price + val;
      break;
    case 'fixed':
      rawPrice = val;
      break;
  }

  const unclampedPrice =
    rule.op === 'keep' ? roundMoney(variant.price) : applyCharmRounding(rawPrice, rule.rounding);
  let newPrice = unclampedPrice;
  let guardrail: 'none' | 'skipped' | 'clamped' = 'none';

  let newCost = variant.unitCost;
  const costVal = Number.isFinite(rule.unitCostValue) ? rule.unitCostValue : 0;
  if (rule.unitCostOp === 'set' && costVal >= 0) {
    newCost = roundMoney(costVal);
  } else if (rule.unitCostOp === 'adjust_pct' && variant.unitCost !== null) {
    newCost = roundMoney(variant.unitCost * (1 + costVal / 100));
  }

  const netCosts = normalizeNetCosts(rule);
  const impossibleFloor =
    newCost !== null &&
    rule.marginFloorPct !== null &&
    Number.isFinite(rule.marginFloorPct) &&
    rule.marginFloorPct > 0 &&
    rule.marginFloorPct + netCosts.paymentFeePct >= 99;

  if (impossibleFloor) {
    return {
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice: variant.price,
      newPrice: variant.price,
      unclampedPrice,
      guardrail: 'skipped',
      prevCompareAt: variant.compareAtPrice,
      newCompareAt: variant.compareAtPrice,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
    };
  }

  const floorPrice = computeFloorPrice(newCost, rule.marginFloorPct, netCosts);
  if (floorPrice !== null && unclampedPrice < floorPrice) {
    if (rule.marginFloorMode === 'skip') {
      return {
        productId: variant.productId,
        variantId: variant.id,
        productTitle: variant.productTitle,
        variantTitle: variant.variantTitle,
        prevPrice: variant.price,
        newPrice: variant.price,
        unclampedPrice,
        guardrail: 'skipped',
        prevCompareAt: variant.compareAtPrice,
        newCompareAt: variant.compareAtPrice,
        prevCost: variant.unitCost,
        newCost: variant.unitCost,
        prevTags: variant.tags,
        newTags: variant.tags,
      };
    }
    let clamped = applyCharmRounding(floorPrice, rule.rounding);
    if (clamped < floorPrice) clamped = roundMoney(clamped + 1);
    newPrice = clamped;
    guardrail = 'clamped';
  }

  let newCompareAt = variant.compareAtPrice;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = variant.price > newPrice ? variant.price : variant.compareAtPrice;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    const pct = Number.isFinite(rule.compareAtPct) ? rule.compareAtPct : 25;
    newCompareAt = applyCharmRounding(newPrice * (1 + pct / 100), rule.rounding);
  }

  return {
    productId: variant.productId,
    variantId: variant.id,
    productTitle: variant.productTitle,
    variantTitle: variant.variantTitle,
    prevPrice: variant.price,
    newPrice,
    unclampedPrice,
    guardrail,
    prevCompareAt: variant.compareAtPrice,
    newCompareAt,
    prevCost: variant.unitCost,
    newCost,
    prevTags: variant.tags,
    newTags: variant.tags,
  };
}

export function computeTagChange(variant: ProductVariant, rule: TagRule): SnapshotItem {
  const tags = rule.tagsInput
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  let next = [...variant.tags];
  if (rule.op === 'add') {
    for (const t of tags) {
      if (!next.includes(t)) next.push(t);
    }
  } else if (rule.op === 'remove') {
    const rm = new Set(tags);
    next = next.filter((t) => !rm.has(t));
  } else if (rule.op === 'replace' && rule.replaceFrom.trim()) {
    const from = rule.replaceFrom.trim();
    const to = rule.replaceTo.trim();
    next = Array.from(new Set(next.flatMap((t) => (t === from ? (to ? [to] : []) : [t]))));
  }

  return {
    productId: variant.productId,
    variantId: variant.id,
    productTitle: variant.productTitle,
    variantTitle: variant.variantTitle,
    prevPrice: variant.price,
    newPrice: variant.price,
    prevCompareAt: variant.compareAtPrice,
    newCompareAt: variant.compareAtPrice,
    prevCost: variant.unitCost,
    newCost: variant.unitCost,
    prevTags: variant.tags,
    newTags: next,
  };
}

export function calcMarginPct(
  price: number,
  unitCost: number | null,
  costs?: NetCostAssumptions,
): number | null {
  if (unitCost === null || !Number.isFinite(unitCost) || price <= 0) return null;
  const { paymentFeePct, paymentFeeFixed, shippingCost } = normalizeNetCosts(costs);
  const netProfit =
    price - unitCost - shippingCost - price * (paymentFeePct / 100) - paymentFeeFixed;
  return (netProfit / price) * 100;
}

const moneyFormatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(amount: number, currencyCode = 'USD'): string {
  const code = (currencyCode || 'USD').toUpperCase();
  let fmt = moneyFormatters.get(code);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency: code });
      moneyFormatters.set(code, fmt);
    } catch {
      return code === 'USD' ? `$${amount.toFixed(2)}` : `${amount.toFixed(2)} ${code}`;
    }
  }
  return fmt.format(amount);
}

export function computeAutoMarketPrice(basePrice: number, market: MarketCatalogInfo): number {
  const val = market.adjustmentValue ?? 0;
  if (market.adjustmentType === 'PERCENTAGE_INCREASE' && val) {
    return roundMoney(basePrice * (1 + val / 100));
  }
  if (market.adjustmentType === 'PERCENTAGE_DECREASE' && val) {
    return roundMoney(basePrice * (1 - val / 100));
  }
  return roundMoney(basePrice);
}

export function computeMarketPriceSnapshot(
  variant: ProductVariant,
  market: MarketCatalogInfo,
  rule: MarketPriceRule,
): SnapshotItem {
  const existing = market.fixedPrices[variant.id];
  const prevMarketFixed = existing?.originType === 'FIXED';
  const prevPrice = existing ? existing.price : computeAutoMarketPrice(variant.price, market);
  const prevCompareAt = existing ? existing.compareAtPrice : null;

  if (rule.mode === 'reset') {
    const autoPrice = computeAutoMarketPrice(variant.price, market);
    return {
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice,
      newPrice: autoPrice,
      prevCompareAt,
      newCompareAt: null,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
      prevMarketFixed,
      newMarketFixed: false,
    };
  }

  const val = Number.isFinite(rule.value) ? rule.value : 0;
  let rawPrice = prevPrice;
  switch (rule.op) {
    case 'keep':
      rawPrice = prevPrice;
      break;
    case 'decrease_pct':
      rawPrice = prevPrice * (1 - val / 100);
      break;
    case 'increase_pct':
      rawPrice = prevPrice * (1 + val / 100);
      break;
    case 'decrease_amt':
      rawPrice = prevPrice - val;
      break;
    case 'increase_amt':
      rawPrice = prevPrice + val;
      break;
    case 'fixed':
      rawPrice = val;
      break;
  }

  const newPrice = applyCharmRounding(rawPrice, rule.rounding);
  let newCompareAt = prevCompareAt;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = prevPrice > newPrice ? prevPrice : prevCompareAt;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    const pct = Number.isFinite(rule.compareAtPct) ? rule.compareAtPct! : 25;
    newCompareAt = applyCharmRounding(newPrice * (1 + pct / 100), rule.rounding);
  }

  return {
    productId: variant.productId,
    variantId: variant.id,
    productTitle: variant.productTitle,
    variantTitle: variant.variantTitle,
    prevPrice,
    newPrice,
    prevCompareAt,
    newCompareAt,
    prevCost: variant.unitCost,
    newCost: variant.unitCost,
    prevTags: variant.tags,
    newTags: variant.tags,
    prevMarketFixed,
    newMarketFixed: true,
  };
}

export function summarizeMarketPriceRule(
  rule: MarketPriceRule,
  marketTitle: string,
  currencyCode: string,
): string {
  if (rule.mode === 'reset') {
    return `${marketTitle} (${currencyCode}) · Reset fixed prices to auto rate`;
  }
  const opMap: Record<MarketPriceRule['op'], string> = {
    keep: 'Keep price',
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${rule.value.toFixed(2)} ${currencyCode}`,
    increase_amt: `+${rule.value.toFixed(2)} ${currencyCode}`,
    fixed: `Set ${rule.value.toFixed(2)} ${currencyCode}`,
  };
  const parts = [`${marketTitle} (${currencyCode})`, opMap[rule.op]];
  if (rule.rounding !== 'none') parts.push(`.${rule.rounding}`);
  return parts.join(' · ');
}

export function summarizeAutoDiscount(
  input: CreateAutoDiscountInput,
  currencyCode = 'USD',
): string {
  const valueText =
    input.valueType === 'percentage'
      ? `${input.value}% off`
      : `${formatMoney(Number(input.value), currencyCode)} off each item`;
  const scopeText =
    input.scope === 'all'
      ? 'all products'
      : `${Array.from(new Set(input.productIds)).length} product(s)`;
  return `${valueText} on ${scopeText}`;
}

export function summarizeFilter(filter: FilterSpec, selectedCount?: number): string {
  const parts: string[] = [];
  if (filter.collection) parts.push(`Collection: ${filter.collection}`);
  if (filter.vendor) parts.push(`Vendor: ${filter.vendor}`);
  if (filter.productType) parts.push(`Type: ${filter.productType}`);
  if (filter.status) parts.push(`Status: ${filter.status}`);
  if (filter.tag) parts.push(`Tag: ${filter.tag}`);
  if (filter.tags && filter.tags.length > 0) {
    parts.push(`Tags (${filter.tagMatchMode ?? 'any'}): ${filter.tags.join(', ')}`);
  }
  if (filter.excludeTag) parts.push(`Exclude: ${filter.excludeTag}`);
  if (filter.search) parts.push(`Query: "${filter.search}"`);
  if (filter.minPrice || filter.maxPrice) {
    parts.push(`$${filter.minPrice || '0'}-$${filter.maxPrice || '∞'}`);
  }
  if (filter.minInventory || filter.maxInventory) {
    parts.push(`Inv: ${filter.minInventory || '0'}-${filter.maxInventory || '∞'}`);
  }
  if (filter.minMarginPct || filter.maxMarginPct) {
    parts.push(`Margin: ${filter.minMarginPct || '-∞'}%-${filter.maxMarginPct || '∞'}%`);
  }
  if (filter.hasCompareAt) parts.push(`Compare-at: ${filter.hasCompareAt}`);
  if (selectedCount !== undefined) parts.push(`${selectedCount} variants`);
  return parts.length > 0 ? parts.join(' · ') : 'All catalog variants';
}

export function summarizePriceRule(rule: PriceRule, currencyCode = 'USD'): string {
  const opMap: Record<PriceRule['op'], string> = {
    keep: 'Keep price',
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${formatMoney(rule.value, currencyCode)}`,
    increase_amt: `+${formatMoney(rule.value, currencyCode)}`,
    fixed: `Set ${formatMoney(rule.value, currencyCode)}`,
  };
  const parts = [opMap[rule.op]];
  if (rule.op !== 'keep' && rule.rounding !== 'none') parts.push(`.${rule.rounding}`);
  if (rule.compareAtMode === 'move_current') parts.push('compare-at <- current');
  if (rule.compareAtMode === 'clear') parts.push('clear compare-at');
  if (rule.compareAtMode === 'add_pct') parts.push(`compare-at +${rule.compareAtPct}%`);
  if (rule.marginFloorPct && rule.marginFloorPct > 0) {
    const c = normalizeNetCosts(rule);
    if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0 || c.shippingCost > 0) {
      const feeParts: string[] = [];
      if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0) {
        const pct = c.paymentFeePct > 0 ? `${c.paymentFeePct}%` : '';
        const fix = c.paymentFeeFixed > 0 ? formatMoney(c.paymentFeeFixed, currencyCode) : '';
        feeParts.push(`fee ${[pct, fix].filter(Boolean).join('+')}`);
      }
      if (c.shippingCost > 0) feeParts.push(`ship ${formatMoney(c.shippingCost, currencyCode)}`);
      parts.push(
        `min ${rule.marginFloorPct}% net margin (${rule.marginFloorMode}, ${feeParts.join(', ')})`,
      );
    } else {
      parts.push(`min ${rule.marginFloorPct}% margin (${rule.marginFloorMode})`);
    }
  }
  if (rule.unitCostOp === 'set') {
    parts.push(`cost ${formatMoney(rule.unitCostValue, currencyCode)}`);
  } else if (rule.unitCostOp === 'adjust_pct') {
    parts.push(`cost ${rule.unitCostValue >= 0 ? '+' : ''}${rule.unitCostValue}%`);
  }
  return parts.join(' · ');
}

export function summarizeTagRule(rule: TagRule): string {
  if (rule.op === 'replace') {
    return `Replace "${rule.replaceFrom}" -> "${rule.replaceTo}"`;
  }
  return `${rule.op === 'add' ? 'Add' : 'Remove'} [${rule.tagsInput}]`;
}
