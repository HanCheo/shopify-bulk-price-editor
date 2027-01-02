import type {
  CatalogRule,
  CharmRounding,
  FilterSpec,
  InventoryRule,
  NetCostAssumptions,
  OmnibusObservationInput,
  OmnibusObservationSource,
  PriceJob,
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

export function roundNonNegativeMoney(value: number, currencyCode = 'USD'): number {
  const decimals = getCurrencyDecimals(currencyCode);
  if (decimals === 0) {
    return Math.max(0, Math.round(value));
  }
  const factor = 10 ** decimals;
  return Math.max(0, Math.round(value * factor) / factor);
}

export function formatMoneyAmount(value: number, currencyCode = 'USD'): string {
  const decimals = getCurrencyDecimals(currencyCode);
  return roundNonNegativeMoney(value, currencyCode).toFixed(decimals);
}

type ZeroDecimalSegment = readonly [start: number, step: number, max: number];

// Strictly increasing charm-price lattices guarantee monotonic rounding and tight floor clamping.
const ZERO_DECIMAL_CHARM_SEGMENTS: Record<
  Exclude<CharmRounding, 'none'>,
  readonly ZeroDecimalSegment[]
> = {
  '99': [
    [9, 10, 79],
    [90, 100, 9890],
    [9900, 1000, Infinity],
  ],
  '95': [
    [5, 10, 45],
    [50, 100, 9450],
    [9500, 1000, Infinity],
  ],
  '00': [
    [10, 10, 90],
    [100, 100, Infinity],
  ],
};

function zeroDecimalCharmCeil(value: number, rounding: Exclude<CharmRounding, 'none'>): number {
  const segs = ZERO_DECIMAL_CHARM_SEGMENTS[rounding];
  for (const [start, step, max] of segs) {
    if (value <= max) {
      if (value <= start) return start;
      return start + Math.ceil((value - start) / step) * step;
    }
  }
  return Math.ceil(value);
}

function zeroDecimalCharmFloor(
  value: number,
  rounding: Exclude<CharmRounding, 'none'>,
): number | null {
  const segs = ZERO_DECIMAL_CHARM_SEGMENTS[rounding];
  for (let i = segs.length - 1; i >= 0; i--) {
    const [start, step, max] = segs[i];
    if (value >= start) {
      if (value >= max) return max;
      return start + Math.floor((value - start) / step) * step;
    }
  }
  return null;
}

export function clampToCharmFloor(
  floorPrice: number,
  rounding: CharmRounding,
  currencyCode: string,
): number {
  if (rounding === 'none') {
    const factor = 10 ** getCurrencyDecimals(currencyCode);
    return roundMoney(Math.ceil(floorPrice * factor - 1e-9) / factor, currencyCode);
  }
  if (isZeroDecimalCurrency(currencyCode)) {
    return zeroDecimalCharmCeil(floorPrice, rounding);
  }
  const clamped = applyCharmRounding(floorPrice, rounding, currencyCode);
  if (clamped >= floorPrice) return clamped;
  return roundMoney(clamped + 1, currencyCode);
}

export function normalizeCompareAt(
  compareAt: number | null,
  newPrice: number,
  mode: PriceRule['compareAtMode'],
  rounding: CharmRounding,
  currencyCode = 'USD',
): number | null {
  if (compareAt === null || !Number.isFinite(compareAt)) return null;
  if (compareAt > newPrice) return compareAt;
  if (mode === 'add_pct') {
    const minStep = 1 / 10 ** getCurrencyDecimals(currencyCode);
    const bumped = clampToCharmFloor(newPrice + minStep, rounding, currencyCode);
    return bumped > newPrice ? bumped : roundMoney(newPrice + minStep, currencyCode);
  }
  return null;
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
    const hi = zeroDecimalCharmCeil(safePrice, rounding);
    const lo = zeroDecimalCharmFloor(safePrice, rounding);
    if (lo === null) return hi;
    return safePrice - lo < hi - safePrice ? lo : hi;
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

export function getFilterCollections(filter?: Partial<FilterSpec>): string[] {
  if (!filter) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(filter.collections)) {
    for (const raw of filter.collections) {
      const val = typeof raw === 'string' ? raw.trim() : '';
      if (val && !seen.has(val)) {
        seen.add(val);
        out.push(val);
      }
    }
  }
  const single = typeof filter.collection === 'string' ? filter.collection.trim() : '';
  if (single && !seen.has(single)) {
    seen.add(single);
    out.push(single);
  }
  return out;
}

export function filterVariants(variants: ProductVariant[], filter: FilterSpec): ProductVariant[] {
  const q = filter.search?.trim().toLowerCase();
  const minPrice = parseOptNum(filter.minPrice);
  const maxPrice = parseOptNum(filter.maxPrice);
  const minInv = parseOptNum(filter.minInventory);
  const maxInv = parseOptNum(filter.maxInventory);
  const minMargin = parseOptNum(filter.minMarginPct);
  const maxMargin = parseOptNum(filter.maxMarginPct);
  const activeCollections = getFilterCollections(filter);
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
    if (
      activeCollections.length > 0 &&
      !activeCollections.some((c) => v.collections.includes(c))
    ) {
      return false;
    }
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
    rule.op === 'keep'
      ? roundNonNegativeMoney(variant.price, currencyCode)
      : applyCharmRounding(rawPrice, rule.rounding, currencyCode);
  let newPrice = unclampedPrice;
  let guardrail: 'none' | 'skipped' | 'clamped' = 'none';

  let newCost = variant.unitCost;
  const costVal = Number.isFinite(rule.unitCostValue) ? Number(rule.unitCostValue) : NaN;
  if (rule.unitCostOp === 'set' && Number.isFinite(costVal) && costVal >= 0) {
    newCost = roundNonNegativeMoney(costVal, currencyCode);
  } else if (rule.unitCostOp === 'adjust_pct' && Number.isFinite(costVal) && variant.unitCost !== null) {
    newCost = roundNonNegativeMoney(variant.unitCost * (1 + costVal / 100), currencyCode);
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
    newPrice = clampToCharmFloor(floorPrice, rule.rounding, currencyCode);
    guardrail = 'clamped';
  }

  let newCompareAt = variant.compareAtPrice;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = variant.price > newPrice ? variant.price : variant.compareAtPrice;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    const comparePct = Number.isFinite(rule.compareAtPct) ? Number(rule.compareAtPct) : 25;
    newCompareAt = applyCharmRounding(
      newPrice * (1 + comparePct / 100),
      rule.rounding,
      currencyCode,
    );
  }

  newCompareAt = normalizeCompareAt(
    newCompareAt,
    newPrice,
    rule.compareAtMode,
    rule.rounding,
    currencyCode,
  );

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
  const cleanTags = (Array.isArray(rule.tags) ? rule.tags : [])
    .map((t) => t.trim())
    .filter(Boolean);
  let next = [...variant.tags];

  if (rule.op === 'add') {
    const seenLower = new Set(next.map((t) => t.toLowerCase()));
    for (const t of cleanTags) {
      const lower = t.toLowerCase();
      if (!seenLower.has(lower)) {
        next.push(t);
        seenLower.add(lower);
      }
    }
  } else if (rule.op === 'remove') {
    const removeLower = new Set(cleanTags.map((t) => t.toLowerCase()));
    next = next.filter((t) => !removeLower.has(t.toLowerCase()));
  } else if (rule.op === 'replace' && rule.replaceFrom?.trim()) {
    const fromLower = rule.replaceFrom.trim().toLowerCase();
    const to = rule.replaceTo?.trim() ?? '';
    const replaced = next.flatMap((t) =>
      t.toLowerCase() === fromLower ? (to ? [to] : []) : [t],
    );
    const seenLower = new Set<string>();
    next = [];
    for (const t of replaced) {
      const lower = t.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        next.push(t);
      }
    }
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
  if (rule.includeDiscountStacking) {
    parts.push('stacking guard');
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
  const tags = Array.isArray(rule.tags) ? rule.tags : [];
  return `${rule.op === 'add' ? 'Add' : 'Remove'} tags: ${tags.join(', ')}`;
}

export function extractOmnibusObservations(
  snapshots: readonly SnapshotItem[],
  options: {
    source: OmnibusObservationSource;
    direction: 'apply' | 'revert';
    currency?: string | null;
    recordedAt?: string;
    skuByVariantId?: ReadonlyMap<string, string>;
    jobKind?: PriceJob['kind'];
  },
): OmnibusObservationInput[] {
  const recordedAt = options.recordedAt ?? new Date().toISOString();
  const out: OmnibusObservationInput[] = [];
  for (const s of snapshots) {
    if (s.guardrail === 'skipped') continue;
    if (options.direction === 'revert') {
      if (s.fxUnavailable) continue;
      if (options.jobKind === 'market_price' && !s.prevMarketFixed) continue;
      if (s.prevPrice === s.newPrice && s.prevCompareAt === s.newCompareAt) continue;
    }
    const price = options.direction === 'apply' ? s.newPrice : s.prevPrice;
    const compareAtPrice = options.direction === 'apply' ? s.newCompareAt : s.prevCompareAt;
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      variantId: s.variantId,
      productId: s.productId,
      currency: options.currency,
      title: s.productTitle,
      variantTitle: s.variantTitle,
      sku: options.skuByVariantId?.get(s.variantId) ?? '',
      price,
      compareAtPrice,
      recordedAt,
      source: options.source,
    });
  }
  return out;
}

export function computeCatalogChange(variant: ProductVariant, rule: CatalogRule): SnapshotItem {
  let newTitle = variant.productTitle;
  const titleOp = rule.titleOp ?? 'keep';
  if (titleOp === 'prefix' && rule.titleValue) {
    newTitle = `${rule.titleValue}${variant.productTitle}`;
  } else if (titleOp === 'suffix' && rule.titleValue) {
    newTitle = `${variant.productTitle}${rule.titleValue}`;
  } else if (titleOp === 'replace' && rule.titleFind) {
    newTitle = variant.productTitle.split(rule.titleFind).join(rule.titleReplace ?? '');
  }
  newTitle = newTitle.trim() || variant.productTitle;

  const prevStatus = variant.status ?? 'ACTIVE';
  const newStatus = rule.status ? rule.status : prevStatus;

  const newVendor =
    rule.vendorOp === 'set' && rule.vendorValue !== undefined
      ? rule.vendorValue.trim()
      : variant.vendor;

  const newProductType =
    rule.productTypeOp === 'set' && rule.productTypeValue !== undefined
      ? rule.productTypeValue.trim()
      : variant.productType;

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
    newTags: variant.tags,
    prevTitle: variant.productTitle,
    newTitle,
    prevStatus,
    newStatus,
    prevVendor: variant.vendor,
    newVendor,
    prevProductType: variant.productType,
    newProductType,
  };
}

export function summarizeCatalogRule(rule: CatalogRule): string {
  const parts: string[] = [];
  if (rule.titleOp === 'prefix' && rule.titleValue) parts.push(`Title prefix "${rule.titleValue}"`);
  else if (rule.titleOp === 'suffix' && rule.titleValue) parts.push(`Title suffix "${rule.titleValue}"`);
  else if (rule.titleOp === 'replace' && rule.titleFind) {
    parts.push(`Title "${rule.titleFind}" -> "${rule.titleReplace ?? ''}"`);
  }
  if (rule.status) parts.push(`Status -> ${rule.status}`);
  if (rule.vendorOp === 'set') parts.push(`Vendor -> "${rule.vendorValue ?? ''}"`);
  if (rule.productTypeOp === 'set') parts.push(`Type -> "${rule.productTypeValue ?? ''}"`);
  return parts.join(' · ') || 'Bulk catalog update';
}

export function computeInventoryChange(
  variant: ProductVariant,
  rule: InventoryRule,
  locationId: string,
  locationName: string,
  currentQty?: number,
): SnapshotItem {
  const prevInventory = Math.max(
    0,
    Math.floor(currentQty !== undefined ? currentQty : (variant.inventoryQuantity ?? 0)),
  );
  const val = Math.max(0, Math.floor(Number.isFinite(rule.value) ? rule.value : 0));
  let newInventory = prevInventory;
  if (rule.op === 'set') newInventory = val;
  else if (rule.op === 'increase') newInventory = prevInventory + val;
  else if (rule.op === 'decrease') newInventory = Math.max(0, prevInventory - val);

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
    newTags: variant.tags,
    inventoryItemId: variant.inventoryItemId,
    locationId,
    locationName,
    prevInventory,
    newInventory,
  };
}

export function summarizeInventoryRule(rule: InventoryRule, locationName: string): string {
  const val = Math.max(0, Math.floor(rule.value));
  const opStr =
    rule.op === 'set' ? `Set qty = ${val}` : rule.op === 'increase' ? `Increase +${val}` : `Decrease -${val} (floor 0)`;
  return `${locationName} · ${opStr}`;
}
