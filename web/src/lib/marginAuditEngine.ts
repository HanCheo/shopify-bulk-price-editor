import {
  clampToCharmFloor,
  formatMoneyAmount,
  getCurrencyDecimals,
  roundMoney,
  roundNonNegativeMoney,
} from './priceEngine';
import type {
  AutoDiscount,
  CollectionMembershipMap,
  MarginAuditAssumptions,
  MarginAuditDiscountKind,
  MarginAuditItem,
  MarginAuditRiskStatus,
  MarginAuditRounding,
  MarginAuditScanResult,
  MarginAuditSummary,
  ProductVariant,
  StackedDiscountContribution,
  StoreDiscount,
} from '../types';

const MAX_CLASS_CANDIDATES = 10;
const MAX_SAME_CLASS_CLIQUE = 4;

export interface MarginAuditScanOptions {
  feePct?: number;
  fixedFee?: number;
  shippingCost?: number;
  minMarginPct?: number;
  includeScheduled?: boolean;
  proposedPrices?: Record<string, number>;
  rounding?: MarginAuditRounding;
}

function formatDiscountValueLabel(
  valueType: StoreDiscount['valueType'],
  value: number,
  currencyCode: string,
): string {
  if (valueType === 'free_shipping') return 'Free shipping';
  if (valueType === 'bxgy') return 'BXGY / BOGO';
  if (valueType === 'percentage') return `${Number(value.toFixed(2))}% off`;
  const code = (currencyCode || 'USD').toUpperCase();
  const formatted = formatMoneyAmount(value, code);
  return code === 'USD' ? `$${formatted} off` : `${formatted} ${code} off`;
}

export function autoDiscountToStoreDiscount(
  d: AutoDiscount,
  currencyCode = 'USD',
): StoreDiscount {
  const kind: MarginAuditDiscountKind = d.scope === 'all' ? 'order' : 'product';
  return {
    id: d.id,
    title: d.title,
    code: null,
    kind,
    type: 'automatic',
    status: d.status,
    startsAt: d.startsAt ?? null,
    endsAt: d.endsAt ?? null,
    valueType: d.valueType,
    value: d.value,
    valueCurrency: d.valueType === 'amount' ? currencyCode : null,
    valueLabel: formatDiscountValueLabel(d.valueType, d.value, currencyCode),
    allItems: d.scope === 'all',
    productIds: d.productIds ?? [],
    variantIds: [],
    collectionIds: [],
    combinesWith: d.combinesWith,
  };
}

export function normalizeMarginAuditAssumptions(
  input?: MarginAuditScanOptions,
): MarginAuditAssumptions {
  const rawFeePct = input?.feePct === undefined ? 2.9 : Number(input.feePct);
  const rawFixedFee = input?.fixedFee === undefined ? 0.3 : Number(input.fixedFee);
  const rawShipping = input?.shippingCost === undefined ? 0 : Number(input.shippingCost);
  const rawMinMargin = input?.minMarginPct === undefined ? 20 : Number(input.minMarginPct);
  const feePct = Number.isFinite(rawFeePct) ? Math.max(0, Math.min(95, rawFeePct)) : 2.9;
  const fixedFee = Number.isFinite(rawFixedFee) ? Math.max(0, rawFixedFee) : 0.3;
  const shippingCost = Number.isFinite(rawShipping) ? Math.max(0, rawShipping) : 0;
  const minMarginPct = Number.isFinite(rawMinMargin)
    ? Math.max(0, Math.min(98.99 - feePct, rawMinMargin))
    : 20;
  return {
    feePct,
    fixedFee,
    shippingCost,
    minMarginPct,
    includeScheduled: Boolean(input?.includeScheduled),
    rounding: input?.rounding === '99' ? '99' : 'none',
  };
}

function allowsKind(d: StoreDiscount, kind: MarginAuditDiscountKind): boolean {
  if (kind === 'product') return d.combinesWith.productDiscounts;
  if (kind === 'order') return d.combinesWith.orderDiscounts;
  if (kind === 'shipping') return d.combinesWith.shippingDiscounts;
  return false;
}

export function canDiscountsCombine(a: StoreDiscount, b: StoreDiscount): boolean {
  if (a.id === b.id) return false;
  if (a.kind === 'bxgy' || b.kind === 'bxgy') return false;
  return allowsKind(a, b.kind) && allowsKind(b, a.kind);
}

function discountMatchesVariant(
  d: StoreDiscount,
  variant: ProductVariant,
  collectionMembership?: CollectionMembershipMap,
): boolean {
  if (d.kind === 'shipping') return true;
  if (d.allItems) return true;
  if (d.variantIds.includes(variant.id)) return true;
  if (d.productIds.includes(variant.productId)) return true;
  if (d.collectionIds.length > 0) {
    for (const cid of d.collectionIds) {
      const memberProducts = collectionMembership?.byCollectionId[cid];
      if (memberProducts && memberProducts.includes(variant.productId)) return true;
      const colTitle = collectionMembership?.titleByCollectionId[cid];
      if (colTitle && variant.collections.includes(colTitle)) return true;
      if (variant.collections.includes(cid)) return true;
    }
  }
  return false;
}

function standaloneDiscountSaving(d: StoreDiscount, basePrice: number): number {
  if (basePrice <= 0) return 0;
  if (d.valueType === 'percentage') return basePrice * (d.value / 100);
  if (d.valueType === 'amount') return Math.min(basePrice, d.value);
  return 0;
}

function buildSameClassStacks(
  discounts: StoreDiscount[],
  basePrice: number,
): StoreDiscount[][] {
  if (discounts.length === 0) return [];
  const sorted = discounts.slice().sort((a, b) => {
    const diff = standaloneDiscountSaving(b, basePrice) - standaloneDiscountSaving(a, basePrice);
    if (Math.abs(diff) > 1e-6) return diff;
    return a.id.localeCompare(b.id);
  });

  const stacks: StoreDiscount[][] = [];
  const seenKeys = new Set<string>();
  const addStack = (stack: StoreDiscount[]) => {
    const key = stack
      .map((d) => d.id)
      .sort()
      .join('|');
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    stacks.push(stack);
  };

  for (const d of sorted) addStack([d]);

  const selfCombinable = sorted.filter((d) => allowsKind(d, d.kind));
  const pool = selfCombinable.slice(0, MAX_CLASS_CANDIDATES);

  function searchCliques(startIdx: number, current: StoreDiscount[]): void {
    if (current.length >= 2) addStack([...current]);
    if (current.length >= MAX_SAME_CLASS_CLIQUE) return;
    for (let i = startIdx; i < pool.length; i++) {
      const candidate = pool[i];
      if (current.every((member) => canDiscountsCombine(member, candidate))) {
        current.push(candidate);
        searchCliques(i + 1, current);
        current.pop();
      }
    }
  }
  searchCliques(0, []);

  if (selfCombinable.length > MAX_CLASS_CANDIDATES) {
    const greedy: StoreDiscount[] = [];
    for (const candidate of selfCombinable) {
      if (greedy.every((member) => canDiscountsCombine(member, candidate))) {
        greedy.push(candidate);
      }
    }
    if (greedy.length >= 2) addStack(greedy);
  }

  return stacks;
}

interface CandidateStack {
  productDiscounts: StoreDiscount[];
  orderDiscounts: StoreDiscount[];
  shippingDiscount: StoreDiscount | null;
}

function buildValidCandidateStacks(
  eligibleProducts: StoreDiscount[],
  eligibleOrders: StoreDiscount[],
  eligibleShipping: StoreDiscount[],
  basePrice: number,
): CandidateStack[] {
  const prodStacks = buildSameClassStacks(eligibleProducts, basePrice);
  const ordStacks = buildSameClassStacks(eligibleOrders, basePrice);
  const orderedShipping = eligibleShipping.slice().sort((a, b) => {
    if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  const findCompatibleShipping = (
    prods: StoreDiscount[],
    ords: StoreDiscount[],
  ): StoreDiscount | null => {
    for (const s of orderedShipping) {
      if (
        prods.every((p) => canDiscountsCombine(p, s)) &&
        ords.every((o) => canDiscountsCombine(o, s))
      ) {
        return s;
      }
    }
    return null;
  };

  const candidates: CandidateStack[] = [
    {
      productDiscounts: [],
      orderDiscounts: [],
      shippingDiscount: orderedShipping[0] ?? null,
    },
  ];

  for (const ps of prodStacks) {
    candidates.push({
      productDiscounts: ps,
      orderDiscounts: [],
      shippingDiscount: findCompatibleShipping(ps, []),
    });
  }
  for (const os of ordStacks) {
    candidates.push({
      productDiscounts: [],
      orderDiscounts: os,
      shippingDiscount: findCompatibleShipping([], os),
    });
  }
  for (const ps of prodStacks) {
    for (const os of ordStacks) {
      if (!ps.every((p) => os.every((o) => canDiscountsCombine(p, o)))) continue;
      candidates.push({
        productDiscounts: ps,
        orderDiscounts: os,
        shippingDiscount: findCompatibleShipping(ps, os),
      });
    }
  }
  return candidates;
}

function applyClassDiscounts(
  subtotal: number,
  discounts: StoreDiscount[],
): { after: number; contributions: Array<{ discount: StoreDiscount; amount: number }> } {
  const ordered = discounts.slice().sort((a, b) => {
    if (a.valueType !== b.valueType) return a.valueType === 'percentage' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  let current = Math.max(0, subtotal);
  const contributions: Array<{ discount: StoreDiscount; amount: number }> = [];
  for (const d of ordered) {
    let amt = 0;
    if (d.valueType === 'percentage') amt = current * (d.value / 100);
    else if (d.valueType === 'amount') amt = Math.min(current, d.value);
    amt = Math.max(0, Math.min(current, amt));
    current = Math.max(0, current - amt);
    contributions.push({ discount: d, amount: amt });
  }
  return { after: current, contributions };
}

interface EvaluatedStack {
  effectiveCheckoutPrice: number;
  stackedDiscountTotal: number;
  shippingAbsorbed: number;
  paymentFee: number;
  netRevenueAfterFees: number;
  worstCaseStack: StackedDiscountContribution[];
}

function evaluateCandidateAtPrice(
  price: number,
  candidate: CandidateStack,
  assumptions: MarginAuditAssumptions,
  currencyCode: string,
): EvaluatedStack {
  const safePrice = Math.max(0, price);
  const prodRes = applyClassDiscounts(safePrice, candidate.productDiscounts);
  const ordRes = applyClassDiscounts(prodRes.after, candidate.orderDiscounts);
  const effectiveCheckoutPrice = Math.max(0, ordRes.after);
  const stackedDiscountTotal = Math.max(0, safePrice - effectiveCheckoutPrice);
  const shippingAbsorbed = candidate.shippingDiscount ? assumptions.shippingCost : 0;
  const paymentFee =
    effectiveCheckoutPrice > 0
      ? effectiveCheckoutPrice * (assumptions.feePct / 100) + assumptions.fixedFee
      : 0;
  const netRevenueAfterFees = effectiveCheckoutPrice - paymentFee - shippingAbsorbed;

  const stackEntries: StackedDiscountContribution[] = [];
  for (const c of [...prodRes.contributions, ...ordRes.contributions]) {
    stackEntries.push({
      id: c.discount.id,
      title: c.discount.title,
      ...(c.discount.code ? { code: c.discount.code } : {}),
      kind: c.discount.kind,
      type: c.discount.type,
      valueLabel: c.discount.valueLabel,
      discountAmount: roundNonNegativeMoney(c.amount, currencyCode),
    });
  }
  if (candidate.shippingDiscount) {
    stackEntries.push({
      id: candidate.shippingDiscount.id,
      title: candidate.shippingDiscount.title,
      ...(candidate.shippingDiscount.code ? { code: candidate.shippingDiscount.code } : {}),
      kind: 'shipping',
      type: candidate.shippingDiscount.type,
      valueLabel: candidate.shippingDiscount.valueLabel,
      discountAmount: roundNonNegativeMoney(shippingAbsorbed, currencyCode),
    });
  }

  return {
    effectiveCheckoutPrice,
    stackedDiscountTotal,
    shippingAbsorbed,
    paymentFee,
    netRevenueAfterFees,
    worstCaseStack: stackEntries,
  };
}

function selectWorstEvaluation(
  price: number,
  candidates: CandidateStack[],
  assumptions: MarginAuditAssumptions,
  currencyCode: string,
): EvaluatedStack {
  let worst = evaluateCandidateAtPrice(price, candidates[0], assumptions, currencyCode);
  for (let i = 1; i < candidates.length; i++) {
    const evalRes = evaluateCandidateAtPrice(price, candidates[i], assumptions, currencyCode);
    const diff = evalRes.netRevenueAfterFees - worst.netRevenueAfterFees;
    if (
      diff < -1e-6 ||
      (Math.abs(diff) <= 1e-6 && evalRes.worstCaseStack.length > worst.worstCaseStack.length)
    ) {
      worst = evalRes;
    }
  }
  return worst;
}

function computeRecommendedSafePrice(
  unitCost: number | null,
  candidates: CandidateStack[],
  assumptions: MarginAuditAssumptions,
  currencyCode: string,
): number | null {
  if (unitCost === null || !Number.isFinite(unitCost) || unitCost < 0) return null;
  const denom = 1 - (assumptions.feePct + assumptions.minMarginPct) / 100;
  if (denom <= 0.01) return null;

  let maxRawPrice = 0;
  for (const candidate of candidates) {
    let mp = 1;
    let ap = 0;
    for (const d of candidate.productDiscounts) {
      if (d.valueType === 'percentage') mp *= 1 - d.value / 100;
      else if (d.valueType === 'amount') ap += d.value;
    }
    let mo = 1;
    let ao = 0;
    for (const d of candidate.orderDiscounts) {
      if (d.valueType === 'percentage') mo *= 1 - d.value / 100;
      else if (d.valueType === 'amount') ao += d.value;
    }
    const totalMult = mp * mo;
    if (totalMult <= 1e-6) return null;
    const totalFixed = ap * mo + ao;
    const shipAbsorbed = candidate.shippingDiscount ? assumptions.shippingCost : 0;
    const requiredCheckout = (unitCost + assumptions.fixedFee + shipAbsorbed) / denom;
    const requiredListPrice = (requiredCheckout + totalFixed) / totalMult;
    if (requiredListPrice > maxRawPrice) maxRawPrice = requiredListPrice;
  }

  if (maxRawPrice <= 0) return null;
  let safePrice = clampToCharmFloor(maxRawPrice, assumptions.rounding, currencyCode);

  const decimals = getCurrencyDecimals(currencyCode);
  const step = assumptions.rounding === '99' && decimals > 0 ? 1 : 1 / 10 ** decimals;
  for (let tries = 0; tries < 3; tries++) {
    const check = selectWorstEvaluation(safePrice, candidates, assumptions, currencyCode);
    const profit = check.netRevenueAfterFees - unitCost;
    const margin =
      check.effectiveCheckoutPrice > 0 ? (profit / check.effectiveCheckoutPrice) * 100 : -100;
    if (profit >= -1e-6 && margin >= assumptions.minMarginPct - 1e-6) break;
    safePrice =
      assumptions.rounding === '99'
        ? clampToCharmFloor(safePrice + step, '99', currencyCode)
        : roundMoney(safePrice + step, currencyCode);
  }

  return safePrice;
}

export function evaluateVariantWithDiscounts(
  variant: ProductVariant,
  discounts: StoreDiscount[],
  assumptions: MarginAuditAssumptions,
  currencyCode: string,
  collectionMembership?: CollectionMembershipMap,
  overridePrice?: number,
  overrideUnitCost?: number | null,
): MarginAuditItem {
  const price =
    overridePrice !== undefined && Number.isFinite(overridePrice) && overridePrice >= 0
      ? overridePrice
      : variant.price;
  const unitCost = overrideUnitCost !== undefined ? overrideUnitCost : variant.unitCost;

  const activeDiscounts = discounts.filter(
    (d) => d.status === 'ACTIVE' || (assumptions.includeScheduled && d.status === 'SCHEDULED'),
  );

  const eligibleProducts: StoreDiscount[] = [];
  const eligibleOrders: StoreDiscount[] = [];
  const eligibleShipping: StoreDiscount[] = [];
  const bxgyWarnings: string[] = [];

  for (const d of activeDiscounts) {
    if (!discountMatchesVariant(d, variant, collectionMembership)) continue;
    if (d.kind === 'bxgy') {
      bxgyWarnings.push(d.code ? `${d.title} (${d.code})` : d.title);
    } else if (d.kind === 'product') {
      eligibleProducts.push(d);
    } else if (d.kind === 'order') {
      eligibleOrders.push(d);
    } else if (d.kind === 'shipping') {
      eligibleShipping.push(d);
    }
  }

  const candidates = buildValidCandidateStacks(
    eligibleProducts,
    eligibleOrders,
    eligibleShipping,
    price,
  );
  const worst = selectWorstEvaluation(price, candidates, assumptions, currencyCode);

  const netProfitRaw = unitCost !== null ? worst.netRevenueAfterFees - unitCost : null;
  const netMarginRaw =
    netProfitRaw === null
      ? null
      : worst.effectiveCheckoutPrice > 0
        ? (netProfitRaw / worst.effectiveCheckoutPrice) * 100
        : netProfitRaw < 0
          ? -100
          : 0;

  let riskStatus: MarginAuditRiskStatus;
  if (unitCost === null) {
    riskStatus = 'missing_cost';
  } else if (netProfitRaw !== null && netProfitRaw < -1e-6) {
    riskStatus = 'loss';
  } else if (netMarginRaw !== null && netMarginRaw < assumptions.minMarginPct - 1e-6) {
    riskStatus = 'below_floor';
  } else {
    riskStatus = 'healthy';
  }

  const recommendedSafePrice = computeRecommendedSafePrice(
    unitCost,
    candidates,
    assumptions,
    currencyCode,
  );

  const decimals = getCurrencyDecimals(currencyCode);
  const factor = 10 ** decimals;
  const roundSigned = (v: number) => Math.round(v * factor) / factor;

  return {
    variantId: variant.id,
    productId: variant.productId,
    title: variant.productTitle,
    variantTitle: variant.variantTitle,
    sku: variant.sku,
    price,
    compareAtPrice: variant.compareAtPrice,
    unitCost,
    currency: currencyCode,
    effectiveCheckoutPrice: roundNonNegativeMoney(worst.effectiveCheckoutPrice, currencyCode),
    stackedDiscountTotal: roundNonNegativeMoney(worst.stackedDiscountTotal, currencyCode),
    shippingAbsorbed: roundNonNegativeMoney(worst.shippingAbsorbed, currencyCode),
    paymentFee: roundNonNegativeMoney(worst.paymentFee, currencyCode),
    netProfit: netProfitRaw !== null ? roundSigned(netProfitRaw) : null,
    netMarginPct: netMarginRaw !== null ? Number(netMarginRaw.toFixed(2)) : null,
    worstCaseStack: worst.worstCaseStack,
    bxgyWarnings,
    riskStatus,
    recommendedSafePrice,
  };
}

const RISK_PRIORITY: Record<MarginAuditRiskStatus, number> = {
  loss: 0,
  below_floor: 1,
  missing_cost: 2,
  healthy: 3,
};

export function runClientMarginAudit(
  variants: ProductVariant[],
  discounts: StoreDiscount[],
  options: MarginAuditScanOptions = {},
  currencyCode = 'USD',
  collectionMembership?: CollectionMembershipMap,
): MarginAuditScanResult {
  const assumptions = normalizeMarginAuditAssumptions(options);
  const includedDiscounts = discounts.filter(
    (d) => d.status === 'ACTIVE' || (assumptions.includeScheduled && d.status === 'SCHEDULED'),
  );

  let combinableDiscountCount = 0;
  for (let i = 0; i < includedDiscounts.length; i++) {
    const a = includedDiscounts[i];
    if (includedDiscounts.some((b, j) => i !== j && canDiscountsCombine(a, b))) {
      combinableDiscountCount += 1;
    }
  }

  const proposed = options.proposedPrices;
  const items = variants.map((v) => {
    const proposedRaw = proposed ? proposed[v.id] : undefined;
    const overridePrice =
      typeof proposedRaw === 'number' && Number.isFinite(proposedRaw) && proposedRaw > 0
        ? proposedRaw
        : undefined;
    return evaluateVariantWithDiscounts(
      v,
      includedDiscounts,
      assumptions,
      currencyCode,
      collectionMembership,
      overridePrice,
    );
  });

  items.sort((a, b) => {
    const prioDiff = RISK_PRIORITY[a.riskStatus] - RISK_PRIORITY[b.riskStatus];
    if (prioDiff !== 0) return prioDiff;
    if (a.riskStatus === 'loss') return (a.netProfit ?? 0) - (b.netProfit ?? 0);
    if (a.riskStatus === 'below_floor' || a.riskStatus === 'healthy') {
      return (a.netMarginPct ?? 0) - (b.netMarginPct ?? 0);
    }
    return b.stackedDiscountTotal - a.stackedDiscountTotal;
  });

  let lossCount = 0;
  let belowFloorCount = 0;
  let missingCostCount = 0;
  let healthyCount = 0;
  let minNetProfit = 0;

  for (const item of items) {
    if (item.riskStatus === 'loss') {
      lossCount += 1;
      if (item.netProfit !== null && item.netProfit < minNetProfit) {
        minNetProfit = item.netProfit;
      }
    } else if (item.riskStatus === 'below_floor') {
      belowFloorCount += 1;
    } else if (item.riskStatus === 'missing_cost') {
      missingCostCount += 1;
    } else {
      healthyCount += 1;
    }
  }

  const summary: MarginAuditSummary = {
    totalVariants: items.length,
    lossCount,
    belowFloorCount,
    missingCostCount,
    healthyCount,
    worstUnitLoss:
      minNetProfit < 0 ? roundNonNegativeMoney(Math.abs(minNetProfit), currencyCode) : 0,
    activeDiscountCount: includedDiscounts.length,
    combinableDiscountCount,
  };

  return {
    scannedAt: new Date().toISOString(),
    currencyCode,
    assumptions,
    summary,
    discounts: includedDiscounts,
    items,
  };
}

// Strict formula-injection safe CSV cell escaping: prefix =, +, -, @, \t, \r with '
export function escapeAuditCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const needsPrefix = /^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(raw.trimStart());
  const safe = needsPrefix ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadAuditCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const lines = [
    headers.map(escapeAuditCsvCell).join(','),
    ...rows.map((r) => r.map(escapeAuditCsvCell).join(',')),
  ];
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
