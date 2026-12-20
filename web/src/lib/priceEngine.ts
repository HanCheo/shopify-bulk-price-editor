import type {
  CharmRounding,
  FilterSpec,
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

export function filterVariants(variants: ProductVariant[], filter: FilterSpec): ProductVariant[] {
  const q = filter.search.trim().toLowerCase();
  const minP = filter.minPrice.trim() !== '' ? Number(filter.minPrice) : null;
  const maxP = filter.maxPrice.trim() !== '' ? Number(filter.maxPrice) : null;

  return variants.filter((v) => {
    if (q) {
      const hay = `${v.productTitle} ${v.variantTitle} ${v.sku} ${v.vendor} ${v.tags.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filter.collection && !v.collections.includes(filter.collection)) return false;
    if (filter.vendor && v.vendor !== filter.vendor) return false;
    if (filter.tag && !v.tags.includes(filter.tag)) return false;
    if (minP !== null && !Number.isNaN(minP) && v.price < minP) return false;
    if (maxP !== null && !Number.isNaN(maxP) && v.price > maxP) return false;
    return true;
  });
}

export function computeFloorPrice(unitCost: number | null, marginFloorPct: number | null): number | null {
  if (unitCost === null || marginFloorPct === null || marginFloorPct <= 0 || marginFloorPct >= 99) {
    return null;
  }
  return roundMoney(unitCost / (1 - marginFloorPct / 100));
}

export function computePriceChange(variant: ProductVariant, rule: PriceRule): SnapshotItem {
  const val = Number.isFinite(rule.value) ? rule.value : 0;
  let rawPrice = variant.price;
  switch (rule.op) {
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

  const unclampedPrice = applyCharmRounding(rawPrice, rule.rounding);
  let newPrice = unclampedPrice;
  let guardrail: 'none' | 'skipped' | 'clamped' = 'none';

  let newCost = variant.unitCost;
  const costVal = Number.isFinite(rule.unitCostValue) ? rule.unitCostValue : 0;
  if (rule.unitCostOp === 'set' && costVal > 0) {
    newCost = roundMoney(costVal);
  } else if (rule.unitCostOp === 'adjust_pct' && variant.unitCost !== null) {
    newCost = roundMoney(variant.unitCost * (1 + costVal / 100));
  }

  const floorPrice = computeFloorPrice(newCost, rule.marginFloorPct);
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

export function calcMarginPct(price: number, unitCost: number | null): number | null {
  if (unitCost === null || price <= 0) return null;
  return ((price - unitCost) / price) * 100;
}

export function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function summarizeFilter(filter: FilterSpec, selectedCount?: number): string {
  const parts: string[] = [];
  if (filter.collection) parts.push(`Collection: ${filter.collection}`);
  if (filter.vendor) parts.push(`Vendor: ${filter.vendor}`);
  if (filter.tag) parts.push(`Tag: ${filter.tag}`);
  if (filter.search) parts.push(`Query: "${filter.search}"`);
  if (filter.minPrice || filter.maxPrice) {
    parts.push(`$${filter.minPrice || '0'}-$${filter.maxPrice || '∞'}`);
  }
  if (selectedCount !== undefined) parts.push(`${selectedCount} variants`);
  return parts.length > 0 ? parts.join(' · ') : 'All catalog variants';
}

export function summarizePriceRule(rule: PriceRule): string {
  const opMap: Record<PriceRule['op'], string> = {
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-$${rule.value.toFixed(2)}`,
    increase_amt: `+$${rule.value.toFixed(2)}`,
    fixed: `Set $${rule.value.toFixed(2)}`,
  };
  const parts = [opMap[rule.op]];
  if (rule.rounding !== 'none') parts.push(`.${rule.rounding}`);
  if (rule.compareAtMode === 'move_current') parts.push('compare-at <- current');
  if (rule.compareAtMode === 'clear') parts.push('clear compare-at');
  if (rule.compareAtMode === 'add_pct') parts.push(`compare-at +${rule.compareAtPct}%`);
  if (rule.marginFloorPct && rule.marginFloorPct > 0) {
    parts.push(`min ${rule.marginFloorPct}% margin (${rule.marginFloorMode})`);
  }
  return parts.join(' · ');
}

export function summarizeTagRule(rule: TagRule): string {
  if (rule.op === 'replace') {
    return `Replace "${rule.replaceFrom}" -> "${rule.replaceTo}"`;
  }
  return `${rule.op === 'add' ? 'Add' : 'Remove'} [${rule.tagsInput}]`;
}
