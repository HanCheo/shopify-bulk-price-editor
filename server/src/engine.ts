import type {
  CharmRounding,
  FilterSpec,
  NetCostAssumptions,
  PriceRule,
  ProductVariant,
  SnapshotItem,
  TagRule,
} from './types.js';

const currencyDecimalsCache = new Map<string, number>();

export function getCurrencyDecimals(currencyCode = 'USD'): number {
  const code = (currencyCode || 'USD').toUpperCase();
  const cached = currencyDecimalsCache.get(code);
  if (cached !== undefined) return cached;
  let decimals = 2;
  try {
    const opts = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).resolvedOptions();
    if (typeof opts.maximumFractionDigits === 'number') {
      decimals = opts.maximumFractionDigits;
    }
  } catch {
    decimals = 2;
  }
  currencyDecimalsCache.set(code, decimals);
  return decimals;
}

export function isZeroDecimalCurrency(currencyCode = 'USD'): boolean {
  return getCurrencyDecimals(currencyCode) === 0;
}

export function roundMoney(value: number, currencyCode = 'USD'): number {
  const decimals = getCurrencyDecimals(currencyCode);
  if (decimals === 0) {
    return Math.max(1, Math.round(value));
  }
  const factor = 10 ** decimals;
  const minVal = 1 / factor;
  return Math.max(minVal, Math.round(value * factor) / factor);
}

export function formatMoneyAmount(value: number, currencyCode = 'USD'): string {
  const decimals = getCurrencyDecimals(currencyCode);
  return roundMoney(value, currencyCode).toFixed(decimals);
}

export function applyCharmRounding(
  price: number,
  rounding: CharmRounding,
  currencyCode = 'USD',
): number {
  if (rounding === 'none') return roundMoney(price, currencyCode);
  const decimals = getCurrencyDecimals(currencyCode);
  if (decimals === 0) {
    const safePrice = Math.max(1, price);
    if (rounding === '00') {
      const step = safePrice >= 100 ? 100 : 10;
      return Math.max(step, Math.round(safePrice / step) * step);
    }
    if (rounding === '99') {
      if (safePrice >= 1000) {
        return Math.max(900, Math.round((safePrice - 900) / 1000) * 1000 + 900);
      }
      if (safePrice >= 100) {
        return Math.max(90, Math.round((safePrice - 90) / 100) * 100 + 90);
      }
      return Math.max(9, Math.round((safePrice - 9) / 10) * 10 + 9);
    }
    if (safePrice >= 1000) {
      return Math.max(500, Math.round((safePrice - 500) / 1000) * 1000 + 500);
    }
    if (safePrice >= 100) {
      return Math.max(50, Math.round((safePrice - 50) / 100) * 100 + 50);
    }
    return Math.max(5, Math.round((safePrice - 5) / 10) * 10 + 5);
  }
  const whole = Math.max(0, Math.floor(price));
  if (rounding === '99') {
    return roundMoney(whole === 0 ? 0.99 : whole - 0.01 + (price >= whole + 0.5 ? 1 : 0), currencyCode);
  }
  if (rounding === '95') {
    return roundMoney(whole === 0 ? 0.95 : whole - 0.05 + (price >= whole + 0.5 ? 1 : 0), currencyCode);
  }
  return roundMoney(Math.max(1, Math.round(price)), currencyCode);
}

function parseOptNum(value: number | string | undefined): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) ? num : null;
}

export function filterVariants(variants: ProductVariant[], filter: FilterSpec): ProductVariant[] {
  const q = filter.search?.trim().toLowerCase();
  const minPrice = parseOptNum(filter.minPrice);
  const maxPrice = parseOptNum(filter.maxPrice);
  const minInv = parseOptNum(filter.minInventory);
  const maxInv = parseOptNum(filter.maxInventory);
  const minMargin = parseOptNum(filter.minMarginPct);
  const maxMargin = parseOptNum(filter.maxMarginPct);
  const multiTags = (filter.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const excludeTag = filter.excludeTag?.trim();
  const variantIdSet =
    filter.variantIds && filter.variantIds.length > 0 ? new Set(filter.variantIds) : null;

  return variants.filter((v) => {
    if (variantIdSet && !variantIdSet.has(v.id)) return false;
    if (filter.vendor && v.vendor !== filter.vendor) return false;
    if (filter.productType && v.productType !== filter.productType) return false;
    if (filter.status && v.status !== filter.status) return false;
    if (minPrice !== null && v.price < minPrice) return false;
    if (maxPrice !== null && v.price > maxPrice) return false;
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
      const marginPct =
        v.unitCost !== null && v.price > 0 ? ((v.price - v.unitCost) / v.price) * 100 : null;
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

export function computeFloorPrice(
  unitCost: number | null,
  marginFloorPct?: number | null,
  costs?: NetCostAssumptions,
  currencyCode = 'USD',
): number | null {
  if (unitCost === null || !Number.isFinite(unitCost) || marginFloorPct === undefined || marginFloorPct === null) {
    return null;
  }
  if (!Number.isFinite(marginFloorPct) || marginFloorPct <= 0 || marginFloorPct >= 99) return null;
  const { paymentFeePct, paymentFeeFixed, shippingCost } = normalizeNetCosts(costs);
  const denom = 1 - (marginFloorPct + paymentFeePct) / 100;
  if (denom <= 0.01) return null;
  const raw = (unitCost + shippingCost + paymentFeeFixed) / denom;
  const decimals = getCurrencyDecimals(currencyCode);
  const factor = 10 ** decimals;
  const minVal = 1 / factor;
  return Math.max(minVal, Math.ceil((raw - 1e-9) * factor) / factor);
}

export function computePriceChange(
  variant: ProductVariant,
  rule: PriceRule,
  currencyCode = 'USD',
): SnapshotItem {
  let rawPrice = variant.price;
  switch (rule.op) {
    case 'keep':
      rawPrice = variant.price;
      break;
    case 'decrease_pct':
      rawPrice = variant.price * (1 - rule.value / 100);
      break;
    case 'increase_pct':
      rawPrice = variant.price * (1 + rule.value / 100);
      break;
    case 'decrease_amt':
      rawPrice = variant.price - rule.value;
      break;
    case 'increase_amt':
      rawPrice = variant.price + rule.value;
      break;
    case 'fixed':
      rawPrice = rule.value;
      break;
  }

  const unclampedPrice =
    rule.op === 'keep'
      ? roundMoney(variant.price, currencyCode)
      : applyCharmRounding(rawPrice, rule.rounding, currencyCode);
  let newPrice = unclampedPrice;
  let guardrail: 'none' | 'skipped' | 'clamped' = 'none';

  let newCost = variant.unitCost;
  if (rule.unitCostOp === 'set' && rule.unitCostValue !== undefined) {
    newCost = roundMoney(rule.unitCostValue, currencyCode);
  } else if (rule.unitCostOp === 'adjust_pct' && rule.unitCostValue !== undefined && variant.unitCost !== null) {
    newCost = roundMoney(variant.unitCost * (1 + rule.unitCostValue / 100), currencyCode);
  }

  const netCosts = normalizeNetCosts(rule);
  const impossibleFloor =
    newCost !== null &&
    rule.marginFloorPct !== undefined &&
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
      inventoryItemId: variant.inventoryItemId,
    };
  }

  const floorPrice = computeFloorPrice(newCost, rule.marginFloorPct, netCosts, currencyCode);
  if (floorPrice !== null && unclampedPrice < floorPrice) {
    if ((rule.marginFloorMode ?? 'clamp') === 'skip') {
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
        inventoryItemId: variant.inventoryItemId,
      };
    }
    let clamped = applyCharmRounding(floorPrice, rule.rounding, currencyCode);
    if (clamped < floorPrice) {
      if (isZeroDecimalCurrency(currencyCode)) {
        const bump =
          rule.rounding === 'none'
            ? 1
            : rule.rounding === '00'
              ? floorPrice >= 100
                ? 100
                : 10
              : floorPrice >= 1000
                ? 1000
                : floorPrice >= 100
                  ? 100
                  : 10;
        while (clamped < floorPrice) {
          clamped = roundMoney(clamped + bump, currencyCode);
        }
      } else {
        clamped = roundMoney(clamped + 1, currencyCode);
      }
    }
    newPrice = clamped;
    guardrail = 'clamped';
  }

  let newCompareAt = variant.compareAtPrice;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = variant.price > newPrice ? variant.price : variant.compareAtPrice;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    newCompareAt = applyCharmRounding(
      newPrice * (1 + (rule.compareAtPct ?? 25) / 100),
      rule.rounding,
      currencyCode,
    );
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
    inventoryItemId: variant.inventoryItemId,
  };
}

export function computeTagChange(variant: ProductVariant, rule: TagRule): SnapshotItem {
  const cleanTags = rule.tags.map((t) => t.trim()).filter(Boolean);
  let next = [...variant.tags];

  if (rule.op === 'add') {
    for (const t of cleanTags) {
      if (!next.includes(t)) next.push(t);
    }
  } else if (rule.op === 'remove') {
    const removeSet = new Set(cleanTags);
    next = next.filter((t) => !removeSet.has(t));
  } else if (rule.op === 'replace' && rule.replaceFrom?.trim()) {
    const from = rule.replaceFrom.trim();
    const to = rule.replaceTo?.trim() ?? '';
    next = next.flatMap((t) => (t === from ? (to ? [to] : []) : [t]));
    next = Array.from(new Set(next));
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

export function summarizePriceRule(rule: PriceRule, currencyCode = 'USD'): string {
  const code = (currencyCode || 'USD').toUpperCase();
  const fmtAmt = (n: number) =>
    code === 'USD' ? `$${formatMoneyAmount(n, code)}` : `${formatMoneyAmount(n, code)} ${code}`;
  const opMap: Record<PriceRule['op'], string> = {
    keep: 'Keep price',
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${fmtAmt(rule.value)}`,
    increase_amt: `+${fmtAmt(rule.value)}`,
    fixed: `Set ${fmtAmt(rule.value)}`,
  };
  const parts = [opMap[rule.op]];
  if (rule.op !== 'keep' && rule.rounding !== 'none') {
    parts.push(
      isZeroDecimalCurrency(code)
        ? rule.rounding === '99'
          ? 'charm 900/90'
          : rule.rounding === '95'
            ? 'charm 500/50'
            : 'round 100'
        : `.${rule.rounding}`,
    );
  }
  if (rule.compareAtMode === 'move_current') parts.push('compare-at <- current');
  if (rule.compareAtMode === 'clear') parts.push('clear compare-at');
  if (rule.compareAtMode === 'add_pct') parts.push(`compare-at +${rule.compareAtPct ?? 25}%`);
  if (rule.marginFloorPct && rule.marginFloorPct > 0) {
    const c = normalizeNetCosts(rule);
    if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0 || c.shippingCost > 0) {
      const feeParts: string[] = [];
      if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0) {
        const pct = c.paymentFeePct > 0 ? `${c.paymentFeePct}%` : '';
        const fix = c.paymentFeeFixed > 0 ? fmtAmt(c.paymentFeeFixed) : '';
        feeParts.push(`fee ${[pct, fix].filter(Boolean).join('+')}`);
      }
      if (c.shippingCost > 0) feeParts.push(`ship ${fmtAmt(c.shippingCost)}`);
      parts.push(
        `min ${rule.marginFloorPct}% net margin (${rule.marginFloorMode ?? 'clamp'}, ${feeParts.join(', ')})`,
      );
    } else {
      parts.push(`min ${rule.marginFloorPct}% margin (${rule.marginFloorMode ?? 'clamp'})`);
    }
  }
  if (rule.unitCostOp === 'set' && rule.unitCostValue !== undefined) {
    parts.push(`cost ${fmtAmt(rule.unitCostValue)}`);
  } else if (rule.unitCostOp === 'adjust_pct' && rule.unitCostValue !== undefined) {
    parts.push(`cost ${rule.unitCostValue >= 0 ? '+' : ''}${rule.unitCostValue}%`);
  }
  return parts.join(' · ');
}

export function summarizeTagRule(rule: TagRule): string {
  if (rule.op === 'replace') {
    return `Replace "${rule.replaceFrom ?? ''}" -> "${rule.replaceTo ?? ''}"`;
  }
  return `${rule.op === 'add' ? 'Add' : 'Remove'} tags: ${rule.tags.join(', ')}`;
}
