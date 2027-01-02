import { translate, type UiLocale } from './i18n';
import type {
  CatalogRule,
  CharmRounding,
  CreateAutoDiscountInput,
  FilterSpec,
  InventoryRule,
  MarketCatalogInfo,
  MarketPriceRule,
  NetCostAssumptions,
  PriceRule,
  ProductVariant,
  SnapshotItem,
  TagRule,
} from '../types';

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

export function getCharmRoundingOptions(
  currencyCode: string,
  lang: UiLocale = 'en',
): Array<{ value: CharmRounding; label: string }> {
  if (isZeroDecimalCurrency(currencyCode)) {
    return [
      { value: 'none', label: translate(lang, 'None (whole unit)', '사용 안 함 (정수)') },
      { value: '99', label: translate(lang, 'Charm 900 / 90', '끝자리 900 / 90') },
      { value: '95', label: translate(lang, 'Half-step 500 / 50', '끝자리 500 / 50') },
      { value: '00', label: translate(lang, 'Round to 100', '100 단위 반올림') },
    ];
  }
  return [
    { value: 'none', label: translate(lang, 'None (exact)', '사용 안 함 (정확한 값)') },
    { value: '99', label: translate(lang, 'End in .99', '.99 끝자리') },
    { value: '95', label: translate(lang, 'End in .95', '.95 끝자리') },
    { value: '00', label: translate(lang, 'Whole unit (.00)', '정수 단위 (.00)') },
  ];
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
  const activeCollections = getFilterCollections(filter);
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

export function computeFloorPrice(
  unitCost: number | null,
  marginFloorPct: number | null,
  costs?: NetCostAssumptions,
  currencyCode = 'USD',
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
  } else if (
    rule.unitCostOp === 'adjust_pct' &&
    variant.unitCost !== null &&
    Number.isFinite(costVal)
  ) {
    newCost = roundNonNegativeMoney(variant.unitCost * (1 + costVal / 100), currencyCode);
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

  const floorPrice = computeFloorPrice(newCost, rule.marginFloorPct, netCosts, currencyCode);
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
    newPrice = clampToCharmFloor(floorPrice, rule.rounding, currencyCode);
    guardrail = 'clamped';
  }

  let newCompareAt = variant.compareAtPrice;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = variant.price > newPrice ? variant.price : variant.compareAtPrice;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    const pct = Number.isFinite(rule.compareAtPct) ? rule.compareAtPct : 25;
    newCompareAt = applyCharmRounding(newPrice * (1 + pct / 100), rule.rounding, currencyCode);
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
  };
}

export function computeTagChange(variant: ProductVariant, rule: TagRule): SnapshotItem {
  const tags = rule.tagsInput
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  let next = [...variant.tags];
  if (rule.op === 'add') {
    const seenLower = new Set(next.map((t) => t.toLowerCase()));
    for (const t of tags) {
      const lower = t.toLowerCase();
      if (!seenLower.has(lower)) {
        next.push(t);
        seenLower.add(lower);
      }
    }
  } else if (rule.op === 'remove') {
    const rmLower = new Set(tags.map((t) => t.toLowerCase()));
    next = next.filter((t) => !rmLower.has(t.toLowerCase()));
  } else if (rule.op === 'replace' && rule.replaceFrom.trim()) {
    const fromLower = rule.replaceFrom.trim().toLowerCase();
    const to = rule.replaceTo.trim();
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

export function formatMoney(amount: number, currencyCode = 'USD', intlLocale?: string): string {
  const code = (currencyCode || 'USD').toUpperCase();
  const cacheKey = `${intlLocale ?? ''}:${code}`;
  let fmt = moneyFormatters.get(cacheKey);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat(intlLocale, { style: 'currency', currency: code });
      moneyFormatters.set(cacheKey, fmt);
    } catch {
      return code === 'USD' ? `$${amount.toFixed(2)}` : `${amount.toFixed(2)} ${code}`;
    }
  }
  return fmt.format(amount);
}

export function computeAutoMarketPrice(basePrice: number, market: MarketCatalogInfo): number {
  const currency = market.currencyCode || 'USD';
  const val = market.adjustmentValue ?? 0;
  if (market.adjustmentType === 'PERCENTAGE_INCREASE' && val) {
    return roundMoney(basePrice * (1 + val / 100), currency);
  }
  if (market.adjustmentType === 'PERCENTAGE_DECREASE' && val) {
    return roundMoney(basePrice * (1 - val / 100), currency);
  }
  return roundMoney(basePrice, currency);
}

export function computeMarketPriceSnapshot(
  variant: ProductVariant,
  market: MarketCatalogInfo,
  rule: MarketPriceRule,
  storeCurrencyCode?: string,
): SnapshotItem {
  const marketCurrency = market.currencyCode || 'USD';
  const isCrossCurrency = Boolean(
    storeCurrencyCode && marketCurrency.toUpperCase() !== storeCurrencyCode.toUpperCase(),
  );
  const existing = market.fixedPrices[variant.id];
  const prevMarketFixed = existing?.originType === 'FIXED';
  const missingCrossFx = !existing && isCrossCurrency;
  const prevPrice = existing
    ? existing.price
    : missingCrossFx
      ? 0
      : computeAutoMarketPrice(variant.price, market);
  const prevCompareAt = existing ? existing.compareAtPrice : null;

  if (rule.mode === 'reset') {
    const autoPrice = isCrossCurrency ? prevPrice : computeAutoMarketPrice(variant.price, market);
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
      fxUnavailable: isCrossCurrency || undefined,
    };
  }

  if (missingCrossFx && rule.op !== 'fixed') {
    return {
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice: 0,
      newPrice: 0,
      guardrail: 'skipped',
      prevCompareAt: null,
      newCompareAt: null,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
      prevMarketFixed: false,
      newMarketFixed: false,
      fxUnavailable: true,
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

  const newPrice = applyCharmRounding(rawPrice, rule.rounding, marketCurrency);
  let newCompareAt = prevCompareAt;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = !missingCrossFx && prevPrice > newPrice ? prevPrice : prevCompareAt;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    const pct = Number.isFinite(rule.compareAtPct) ? rule.compareAtPct! : 25;
    newCompareAt = applyCharmRounding(newPrice * (1 + pct / 100), rule.rounding, marketCurrency);
  }
  newCompareAt = normalizeCompareAt(
    newCompareAt,
    newPrice,
    rule.compareAtMode,
    rule.rounding,
    marketCurrency,
  );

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
    fxUnavailable: missingCrossFx || undefined,
  };
}

function roundingSummaryLabel(
  rounding: CharmRounding,
  currencyCode: string,
  lang: UiLocale,
): string {
  if (isZeroDecimalCurrency(currencyCode)) {
    if (rounding === '99') return translate(lang, 'charm 900/90', '끝자리 900/90');
    if (rounding === '95') return translate(lang, 'charm 500/50', '끝자리 500/50');
    return translate(lang, 'round 100', '100 단위');
  }
  return `.${rounding}`;
}

export function summarizeMarketPriceRule(
  rule: MarketPriceRule,
  marketTitle: string,
  currencyCode: string,
  lang: UiLocale = 'en',
): string {
  if (rule.mode === 'reset') {
    return translate(
      lang,
      `${marketTitle} (${currencyCode}) · Reset fixed prices to auto rate`,
      `${marketTitle} (${currencyCode}) · 고정 가격 해제 (자동 환율 복원)`,
    );
  }
  const formattedAmt = formatMoney(rule.value, currencyCode);
  const opMap: Record<MarketPriceRule['op'], string> = {
    keep: translate(lang, 'Keep price', '가격 유지'),
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${formattedAmt}`,
    increase_amt: `+${formattedAmt}`,
    fixed: translate(lang, `Set ${formattedAmt}`, `고정 ${formattedAmt}`),
  };
  const parts = [`${marketTitle} (${currencyCode})`, opMap[rule.op]];
  if (rule.rounding !== 'none') {
    parts.push(roundingSummaryLabel(rule.rounding, currencyCode, lang));
  }
  return parts.join(' · ');
}

export function summarizeAutoDiscount(
  input: CreateAutoDiscountInput,
  currencyCode = 'USD',
  lang: UiLocale = 'en',
): string {
  const count = Array.from(new Set(input.productIds)).length;
  const formattedAmt = formatMoney(Number(input.value), currencyCode);
  if (input.valueType === 'percentage') {
    return input.scope === 'all'
      ? translate(lang, `${input.value}% off on all products`, `전체 상품 · ${input.value}% 할인`)
      : translate(
          lang,
          `${input.value}% off on ${count} product(s)`,
          `${count}개 상품 · ${input.value}% 할인`,
        );
  }
  return input.scope === 'all'
    ? translate(
        lang,
        `${formattedAmt} off each item on all products`,
        `전체 상품 · 품목당 ${formattedAmt} 할인`,
      )
    : translate(
        lang,
        `${formattedAmt} off each item on ${count} product(s)`,
        `${count}개 상품 · 품목당 ${formattedAmt} 할인`,
      );
}

export function summarizeFilter(
  filter: FilterSpec,
  selectedCount?: number,
  lang: UiLocale = 'en',
  currencyCode = 'USD',
): string {
  const parts: string[] = [];
  const activeCollections = getFilterCollections(filter);
  if (activeCollections.length > 0) {
    const label =
      activeCollections.length > 1
        ? translate(lang, 'Collections', '컬렉션')
        : translate(lang, 'Collection', '컬렉션');
    parts.push(`${label}: ${activeCollections.join(', ')}`);
  }
  if (filter.vendor) parts.push(`${translate(lang, 'Vendor', '공급업체')}: ${filter.vendor}`);
  if (filter.productType) parts.push(`${translate(lang, 'Type', '유형')}: ${filter.productType}`);
  if (filter.status) parts.push(`${translate(lang, 'Status', '상태')}: ${filter.status}`);
  if (filter.tag) parts.push(`${translate(lang, 'Tag', '태그')}: ${filter.tag}`);
  if (filter.tags && filter.tags.length > 0) {
    const modeLabel =
      filter.tagMatchMode === 'all'
        ? translate(lang, 'all', '모두 포함')
        : translate(lang, 'any', '하나라도');
    parts.push(`${translate(lang, 'Tags', '태그')} (${modeLabel}): ${filter.tags.join(', ')}`);
  }
  if (filter.excludeTag) parts.push(`${translate(lang, 'Exclude', '제외')}: ${filter.excludeTag}`);
  if (filter.search) parts.push(`${translate(lang, 'Query', '검색')}: "${filter.search}"`);
  if (filter.minPrice || filter.maxPrice) {
    const minStr = filter.minPrice ? formatMoney(Number(filter.minPrice), currencyCode) : '0';
    const maxStr = filter.maxPrice ? formatMoney(Number(filter.maxPrice), currencyCode) : '∞';
    parts.push(`${minStr}–${maxStr}`);
  }
  if (filter.minInventory || filter.maxInventory) {
    parts.push(
      `${translate(lang, 'Inv', '재고')}: ${filter.minInventory || '0'}–${filter.maxInventory || '∞'}`,
    );
  }
  if (filter.minMarginPct || filter.maxMarginPct) {
    parts.push(
      `${translate(lang, 'Margin', '마진')}: ${filter.minMarginPct || '-∞'}%–${filter.maxMarginPct || '∞'}%`,
    );
  }
  if (filter.hasCompareAt) {
    parts.push(
      `${translate(lang, 'Compare-at', '비교가')}: ${
        filter.hasCompareAt === 'yes' ? translate(lang, 'yes', '있음') : translate(lang, 'no', '없음')
      }`,
    );
  }
  if (selectedCount !== undefined) {
    parts.push(translate(lang, `${selectedCount} variants`, `${selectedCount}개 옵션`));
  }
  return parts.length > 0
    ? parts.join(' · ')
    : translate(lang, 'All catalog variants', '전체 카탈로그 옵션');
}

export function summarizePriceRule(
  rule: PriceRule,
  currencyCode = 'USD',
  lang: UiLocale = 'en',
): string {
  const formattedAmt = formatMoney(rule.value, currencyCode);
  const opMap: Record<PriceRule['op'], string> = {
    keep: translate(lang, 'Keep price', '가격 유지'),
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${formattedAmt}`,
    increase_amt: `+${formattedAmt}`,
    fixed: translate(lang, `Set ${formattedAmt}`, `고정 ${formattedAmt}`),
  };
  const parts = [opMap[rule.op]];
  if (rule.op !== 'keep' && rule.rounding !== 'none') {
    parts.push(roundingSummaryLabel(rule.rounding, currencyCode, lang));
  }
  if (rule.compareAtMode === 'move_current') {
    parts.push(translate(lang, 'compare-at <- current', '비교가 ← 현재가'));
  }
  if (rule.compareAtMode === 'clear') {
    parts.push(translate(lang, 'clear compare-at', '비교가 삭제'));
  }
  if (rule.compareAtMode === 'add_pct') {
    parts.push(translate(lang, `compare-at +${rule.compareAtPct}%`, `비교가 +${rule.compareAtPct}%`));
  }
  if (rule.marginFloorPct && rule.marginFloorPct > 0) {
    const modeLabel =
      rule.marginFloorMode === 'skip'
        ? translate(lang, 'skip', '건너뜀')
        : translate(lang, 'clamp', '하한 고정');
    const c = normalizeNetCosts(rule);
    if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0 || c.shippingCost > 0) {
      const feeParts: string[] = [];
      if (c.paymentFeePct > 0 || c.paymentFeeFixed > 0) {
        const pct = c.paymentFeePct > 0 ? `${c.paymentFeePct}%` : '';
        const fix = c.paymentFeeFixed > 0 ? formatMoney(c.paymentFeeFixed, currencyCode) : '';
        feeParts.push(`${translate(lang, 'fee', '수수료')} ${[pct, fix].filter(Boolean).join('+')}`);
      }
      if (c.shippingCost > 0) {
        feeParts.push(`${translate(lang, 'ship', '배송')} ${formatMoney(c.shippingCost, currencyCode)}`);
      }
      parts.push(
        translate(
          lang,
          `min ${rule.marginFloorPct}% net margin (${modeLabel}, ${feeParts.join(', ')})`,
          `최소 순마진 ${rule.marginFloorPct}% (${modeLabel}, ${feeParts.join(', ')})`,
        ),
      );
    } else {
      parts.push(
        translate(
          lang,
          `min ${rule.marginFloorPct}% margin (${modeLabel})`,
          `최소 마진 ${rule.marginFloorPct}% (${modeLabel})`,
        ),
      );
    }
  }
  if (rule.includeDiscountStacking) {
    parts.push(translate(lang, 'stacking guard', '할인 중첩 반영'));
  }
  if (rule.unitCostOp === 'set') {
    parts.push(`${translate(lang, 'cost', '원가')} ${formatMoney(rule.unitCostValue, currencyCode)}`);
  } else if (rule.unitCostOp === 'adjust_pct') {
    parts.push(
      `${translate(lang, 'cost', '원가')} ${rule.unitCostValue >= 0 ? '+' : ''}${rule.unitCostValue}%`,
    );
  }
  return parts.join(' · ');
}

export function summarizeTagRule(rule: TagRule, lang: UiLocale = 'en'): string {
  if (rule.op === 'replace') {
    return translate(
      lang,
      `Replace "${rule.replaceFrom}" -> "${rule.replaceTo}"`,
      `치환 "${rule.replaceFrom}" → "${rule.replaceTo}"`,
    );
  }
  return rule.op === 'add'
    ? translate(lang, `Add [${rule.tagsInput}]`, `추가 [${rule.tagsInput}]`)
    : translate(lang, `Remove [${rule.tagsInput}]`, `제거 [${rule.tagsInput}]`);
}

export function computeCatalogChange(variant: ProductVariant, rule: CatalogRule): SnapshotItem {
  let newTitle = variant.productTitle;
  if (rule.titleOp === 'prefix' && rule.titleValue) {
    newTitle = `${rule.titleValue}${variant.productTitle}`;
  } else if (rule.titleOp === 'suffix' && rule.titleValue) {
    newTitle = `${variant.productTitle}${rule.titleValue}`;
  } else if (rule.titleOp === 'replace' && rule.titleFind) {
    newTitle = variant.productTitle.split(rule.titleFind).join(rule.titleReplace ?? '');
  }
  newTitle = newTitle.trim() || variant.productTitle;

  const prevStatus = variant.status ?? 'ACTIVE';
  const newStatus = rule.status ? rule.status : prevStatus;
  const newVendor = rule.vendorOp === 'set' ? rule.vendorValue.trim() : variant.vendor;
  const newProductType =
    rule.productTypeOp === 'set' ? rule.productTypeValue.trim() : variant.productType;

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

export function summarizeCatalogRule(rule: CatalogRule, lang: UiLocale = 'en'): string {
  const parts: string[] = [];
  if (rule.titleOp === 'prefix' && rule.titleValue) {
    parts.push(translate(lang, `Title prefix "${rule.titleValue}"`, `제목 접두어 "${rule.titleValue}"`));
  } else if (rule.titleOp === 'suffix' && rule.titleValue) {
    parts.push(translate(lang, `Title suffix "${rule.titleValue}"`, `제목 접미어 "${rule.titleValue}"`));
  } else if (rule.titleOp === 'replace' && rule.titleFind) {
    parts.push(
      translate(
        lang,
        `Title "${rule.titleFind}" -> "${rule.titleReplace}"`,
        `제목 치환 "${rule.titleFind}" → "${rule.titleReplace}"`,
      ),
    );
  }
  if (rule.status) parts.push(translate(lang, `Status -> ${rule.status}`, `상태 → ${rule.status}`));
  if (rule.vendorOp === 'set') {
    parts.push(translate(lang, `Vendor -> "${rule.vendorValue}"`, `공급업체 → "${rule.vendorValue}"`));
  }
  if (rule.productTypeOp === 'set') {
    parts.push(translate(lang, `Type -> "${rule.productTypeValue}"`, `유형 → "${rule.productTypeValue}"`));
  }
  return parts.join(' · ') || translate(lang, 'Bulk catalog update', '대량 카탈로그 수정');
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

export function summarizeInventoryRule(
  rule: InventoryRule,
  locationName: string,
  lang: UiLocale = 'en',
): string {
  const val = Math.max(0, Math.floor(rule.value));
  const opStr =
    rule.op === 'set'
      ? translate(lang, `Set qty = ${val}`, `재고 = ${val}`)
      : rule.op === 'increase'
        ? translate(lang, `Increase +${val}`, `재고 +${val}`)
        : translate(lang, `Decrease -${val} (floor 0)`, `재고 -${val} (최소 0)`);
  return `${locationName} · ${opStr}`;
}

export function escapeCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const trimmedStart = raw.trimStart();
  const needsFormulaPrefix =
    /^[\t\r]/.test(raw) ||
    /^[=+@]/.test(trimmedStart) ||
    (trimmedStart.startsWith('-') && !/^-?\d+(?:\.\d+)?%?$/.test(raw.trim()));
  const safe = needsFormulaPrefix ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
