import {
  clampToCharmFloor,
  formatMoneyAmount,
  getCurrencyDecimals,
  roundMoney,
  roundNonNegativeMoney,
} from './engine.js';
import { detectMissingScope, shopifyGraphql } from './shopify.js';
import {
  ValidationError,
  type AutoDiscount,
  type DiscountDraftInput,
  type DiscountSimulationResult,
  type DiscountSimulationRiskItem,
  type MarginAuditAssumptions,
  type MarginAuditDiscountKind,
  type MarginAuditItem,
  type MarginAuditRiskStatus,
  type MarginAuditRounding,
  type MarginAuditScanResult,
  type MarginAuditSummary,
  type ProductVariant,
  type StackedDiscountContribution,
  type StoreDiscount,
} from './types.js';

const MAX_DISCOUNT_PAGES = 10;
const MAX_DISCOUNT_ITEM_PAGES = 5;
const MAX_COLLECTION_PRODUCT_PAGES = 5;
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

export interface CollectionMembershipMap {
  // collectionId -> Set of productIds (or collection title for fallback matching)
  byCollectionId: Record<string, string[]>;
  titleByCollectionId: Record<string, string>;
}

interface RawCombinesWith {
  productDiscounts?: boolean;
  orderDiscounts?: boolean;
  shippingDiscounts?: boolean;
}

interface RawDiscountItems {
  __typename?: string;
  allItems?: boolean;
  products?: {
    pageInfo?: { hasNextPage: boolean; endCursor: string | null };
    nodes?: Array<{ id: string }>;
  };
  productVariants?: {
    pageInfo?: { hasNextPage: boolean; endCursor: string | null };
    nodes?: Array<{ id: string }>;
  };
  collections?: { nodes?: Array<{ id: string; title?: string }> };
}

interface RawDiscountValue {
  __typename?: string;
  percentage?: number;
  amount?: { amount: string; currencyCode?: string };
}

interface RawDiscountUnion {
  __typename?: string;
  title?: string;
  status?: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
  startsAt?: string | null;
  endsAt?: string | null;
  discountClasses?: string[];
  combinesWith?: RawCombinesWith;
  codes?: { nodes?: Array<{ code: string }> };
  customerGets?: {
    value?: RawDiscountValue | null;
    items?: RawDiscountItems | null;
  } | null;
  customerBuys?: {
    items?: RawDiscountItems | null;
  } | null;
}

const DISCOUNT_ITEMS_FRAGMENT = `
  __typename
  ... on AllDiscountItems {
    allItems
  }
  ... on DiscountProducts {
    products(first: 250) {
      pageInfo { hasNextPage endCursor }
      nodes { id }
    }
    productVariants(first: 250) {
      pageInfo { hasNextPage endCursor }
      nodes { id }
    }
  }
  ... on DiscountCollections {
    collections(first: 50) {
      nodes { id title }
    }
  }
`;

const DISCOUNT_VALUE_FRAGMENT = `
  __typename
  ... on DiscountPercentage {
    percentage
  }
  ... on DiscountAmount {
    amount {
      amount
      currencyCode
    }
  }
`;

const FETCH_STORE_DISCOUNTS_QUERY = `
  query FetchMarginAuditDiscounts($cursor: String) {
    discountNodes(first: 50, after: $cursor, query: "status:active OR status:scheduled") {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        discount {
          __typename
          ... on DiscountAutomaticBasic {
            title
            status
            startsAt
            endsAt
            discountClasses
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
            customerGets {
              value { ${DISCOUNT_VALUE_FRAGMENT} }
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
          }
          ... on DiscountCodeBasic {
            title
            status
            startsAt
            endsAt
            discountClasses
            codes(first: 1) {
              nodes { code }
            }
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
            customerGets {
              value { ${DISCOUNT_VALUE_FRAGMENT} }
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
          }
          ... on DiscountAutomaticFreeShipping {
            title
            status
            startsAt
            endsAt
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
          }
          ... on DiscountCodeFreeShipping {
            title
            status
            startsAt
            endsAt
            codes(first: 1) {
              nodes { code }
            }
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
          }
          ... on DiscountAutomaticBxgy {
            title
            status
            startsAt
            endsAt
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
            customerGets {
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
            customerBuys {
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
          }
          ... on DiscountCodeBxgy {
            title
            status
            startsAt
            endsAt
            codes(first: 1) {
              nodes { code }
            }
            combinesWith {
              productDiscounts
              orderDiscounts
              shippingDiscounts
            }
            customerGets {
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
            customerBuys {
              items { ${DISCOUNT_ITEMS_FRAGMENT} }
            }
          }
        }
      }
    }
  }
`;

function parseDiscountItems(items?: RawDiscountItems | null): {
  allItems: boolean;
  productIds: string[];
  variantIds: string[];
  collectionIds: string[];
  collectionTitles: Record<string, string>;
} {
  if (!items) {
    return {
      allItems: false,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      collectionTitles: {},
    };
  }
  if (items.__typename === 'AllDiscountItems' || items.allItems) {
    return {
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      collectionTitles: {},
    };
  }
  if (items.__typename === 'DiscountProducts') {
    return {
      allItems: false,
      productIds: (items.products?.nodes ?? []).map((n) => n.id),
      variantIds: (items.productVariants?.nodes ?? []).map((n) => n.id),
      collectionIds: [],
      collectionTitles: {},
    };
  }
  if (items.__typename === 'DiscountCollections') {
    const collectionIds: string[] = [];
    const collectionTitles: Record<string, string> = {};
    for (const c of items.collections?.nodes ?? []) {
      collectionIds.push(c.id);
      if (c.title) collectionTitles[c.id] = c.title;
    }
    return {
      allItems: false,
      productIds: [],
      variantIds: [],
      collectionIds,
      collectionTitles,
    };
  }
  return {
    allItems: false,
    productIds: [],
    variantIds: [],
    collectionIds: [],
    collectionTitles: {},
  };
}

function formatDiscountValueLabel(
  valueType: StoreDiscount['valueType'],
  value: number,
  currencyCode: string,
): string {
  if (valueType === 'free_shipping') return 'Free shipping';
  if (valueType === 'bxgy') return 'BXGY / BOGO';
  if (valueType === 'percentage') {
    const rounded = Number(value.toFixed(2));
    return `${rounded}% off`;
  }
  const code = (currencyCode || 'USD').toUpperCase();
  const formatted = formatMoneyAmount(value, code);
  return code === 'USD' ? `$${formatted} off` : `${formatted} ${code} off`;
}

function parseRawDiscountNode(
  id: string,
  raw: RawDiscountUnion,
  shopCurrency: string,
  collectionTitlesOut: Record<string, string>,
): StoreDiscount | null {
  const typename = raw.__typename;
  if (!typename) return null;
  const status = raw.status ?? 'ACTIVE';
  if (status !== 'ACTIVE' && status !== 'SCHEDULED') return null;

  const combinesWith = {
    productDiscounts: Boolean(raw.combinesWith?.productDiscounts),
    orderDiscounts: Boolean(raw.combinesWith?.orderDiscounts),
    shippingDiscounts: Boolean(raw.combinesWith?.shippingDiscounts),
  };
  const firstCode = raw.codes?.nodes?.[0]?.code?.trim() || null;
  const title = raw.title?.trim() || firstCode || 'Untitled discount';

  if (typename === 'DiscountAutomaticFreeShipping' || typename === 'DiscountCodeFreeShipping') {
    return {
      id,
      title,
      code: typename === 'DiscountCodeFreeShipping' ? (firstCode ?? title) : null,
      kind: 'shipping',
      type: typename === 'DiscountCodeFreeShipping' ? 'code' : 'automatic',
      status,
      startsAt: raw.startsAt ?? null,
      endsAt: raw.endsAt ?? null,
      valueType: 'free_shipping',
      value: 0,
      valueCurrency: null,
      valueLabel: 'Free shipping',
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      combinesWith,
    };
  }

  if (typename === 'DiscountAutomaticBxgy' || typename === 'DiscountCodeBxgy') {
    const gets = parseDiscountItems(raw.customerGets?.items);
    const buys = parseDiscountItems(raw.customerBuys?.items);
    Object.assign(collectionTitlesOut, gets.collectionTitles, buys.collectionTitles);
    const allItems = gets.allItems || buys.allItems;
    return {
      id,
      title,
      code: typename === 'DiscountCodeBxgy' ? (firstCode ?? title) : null,
      kind: 'bxgy',
      type: typename === 'DiscountCodeBxgy' ? 'code' : 'automatic',
      status,
      startsAt: raw.startsAt ?? null,
      endsAt: raw.endsAt ?? null,
      valueType: 'bxgy',
      value: 0,
      valueCurrency: null,
      valueLabel: 'BXGY / BOGO',
      allItems,
      productIds: Array.from(new Set([...gets.productIds, ...buys.productIds])),
      variantIds: Array.from(new Set([...gets.variantIds, ...buys.variantIds])),
      collectionIds: Array.from(new Set([...gets.collectionIds, ...buys.collectionIds])),
      combinesWith,
    };
  }

  if (typename === 'DiscountAutomaticBasic' || typename === 'DiscountCodeBasic') {
    const val = raw.customerGets?.value;
    if (!val) return null;
    let valueType: 'percentage' | 'amount';
    let value: number;
    let valueCurrency: string | null = null;
    if (val.__typename === 'DiscountPercentage' && typeof val.percentage === 'number') {
      valueType = 'percentage';
      value = Math.max(0, Math.min(100, Number((val.percentage * 100).toFixed(4))));
    } else if (val.__typename === 'DiscountAmount' && val.amount?.amount !== undefined) {
      valueType = 'amount';
      value = Math.max(0, Number(val.amount.amount));
      valueCurrency = val.amount.currencyCode || shopCurrency;
      if (!Number.isFinite(value)) return null;
    } else {
      return null;
    }

    const items = parseDiscountItems(raw.customerGets?.items);
    Object.assign(collectionTitlesOut, items.collectionTitles);
    const classes = (raw.discountClasses ?? []).map((c) => c.toUpperCase());
    let kind: MarginAuditDiscountKind;
    if (classes.includes('PRODUCT')) {
      kind = 'product';
    } else if (classes.includes('ORDER')) {
      kind = 'order';
    } else {
      kind = items.allItems ? 'order' : 'product';
    }

    return {
      id,
      title,
      code: typename === 'DiscountCodeBasic' ? (firstCode ?? title) : null,
      kind,
      type: typename === 'DiscountCodeBasic' ? 'code' : 'automatic',
      status,
      startsAt: raw.startsAt ?? null,
      endsAt: raw.endsAt ?? null,
      valueType,
      value,
      valueCurrency,
      valueLabel: formatDiscountValueLabel(valueType, value, valueCurrency ?? shopCurrency),
      allItems: items.allItems || kind === 'order',
      productIds: items.productIds,
      variantIds: items.variantIds,
      collectionIds: items.collectionIds,
      combinesWith,
    };
  }

  return null;
}

async function fetchCollectionProductMemberships(
  shop: string,
  accessToken: string,
  collectionIds: string[],
  knownTitles: Record<string, string>,
): Promise<CollectionMembershipMap> {
  const uniqueIds = Array.from(new Set(collectionIds)).filter(Boolean);
  const byCollectionId: Record<string, string[]> = {};
  const titleByCollectionId: Record<string, string> = { ...knownTitles };
  if (uniqueIds.length === 0) {
    return { byCollectionId, titleByCollectionId };
  }

  const batchQuery = `
    query FetchDiscountCollections($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Collection {
          id
          title
          products(first: 250) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes { id }
          }
        }
      }
    }
  `;

  const nextProductsQuery = `
    query FetchCollectionProductsPage($id: ID!, $cursor: String) {
      collection(id: $id) {
        products(first: 250, after: $cursor) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes { id }
        }
      }
    }
  `;

  interface CollectionNodeResult {
    id?: string;
    title?: string;
    products?: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ id: string }>;
    };
  }

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    const data = await shopifyGraphql<{ nodes: Array<CollectionNodeResult | null> }>(
      shop,
      accessToken,
      batchQuery,
      { ids: chunk },
    );
    for (const node of data.nodes) {
      if (!node?.id || !node.products) continue;
      if (node.title) titleByCollectionId[node.id] = node.title;
      const productIds = node.products.nodes.map((p) => p.id);
      let cursor = node.products.pageInfo.hasNextPage ? node.products.pageInfo.endCursor : null;
      let pages = 1;
      while (cursor && pages < MAX_COLLECTION_PRODUCT_PAGES) {
        const more = await shopifyGraphql<{
          collection: {
            products: {
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
              nodes: Array<{ id: string }>;
            };
          } | null;
        }>(shop, accessToken, nextProductsQuery, { id: node.id, cursor });
        const page = more.collection?.products;
        if (!page) break;
        for (const p of page.nodes) productIds.push(p.id);
        cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
        pages += 1;
      }
      byCollectionId[node.id] = productIds;
    }
  }

  return { byCollectionId, titleByCollectionId };
}

async function hydrateRemainingDiscountItems(
  shop: string,
  accessToken: string,
  discount: StoreDiscount,
  raw: RawDiscountUnion,
): Promise<void> {
  const sections: Array<{
    field: 'customerGets' | 'customerBuys';
    items: RawDiscountItems | null | undefined;
  }> = [
    { field: 'customerGets', items: raw.customerGets?.items },
    { field: 'customerBuys', items: raw.customerBuys?.items },
  ];

  const productSet = new Set(discount.productIds);
  const variantSet = new Set(discount.variantIds);

  const pageProductsQuery = (field: 'customerGets' | 'customerBuys') => `
    query FetchDiscountProductsPage($id: ID!, $cursor: String) {
      discountNode(id: $id) {
        discount {
          ... on DiscountAutomaticBasic {
            ${field === 'customerGets' ? `customerGets { items { ... on DiscountProducts { products(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }` : '__typename'}
          }
          ... on DiscountCodeBasic {
            ${field === 'customerGets' ? `customerGets { items { ... on DiscountProducts { products(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }` : '__typename'}
          }
          ... on DiscountAutomaticBxgy {
            ${field} { items { ... on DiscountProducts { products(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }
          }
          ... on DiscountCodeBxgy {
            ${field} { items { ... on DiscountProducts { products(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }
          }
        }
      }
    }
  `;

  const pageVariantsQuery = (field: 'customerGets' | 'customerBuys') => `
    query FetchDiscountVariantsPage($id: ID!, $cursor: String) {
      discountNode(id: $id) {
        discount {
          ... on DiscountAutomaticBasic {
            ${field === 'customerGets' ? `customerGets { items { ... on DiscountProducts { productVariants(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }` : '__typename'}
          }
          ... on DiscountCodeBasic {
            ${field === 'customerGets' ? `customerGets { items { ... on DiscountProducts { productVariants(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }` : '__typename'}
          }
          ... on DiscountAutomaticBxgy {
            ${field} { items { ... on DiscountProducts { productVariants(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }
          }
          ... on DiscountCodeBxgy {
            ${field} { items { ... on DiscountProducts { productVariants(first: 250, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id } } } } }
          }
        }
      }
    }
  `;

  for (const { field, items } of sections) {
    if (!items || items.__typename !== 'DiscountProducts') continue;

    let prodCursor = items.products?.pageInfo?.hasNextPage
      ? items.products.pageInfo.endCursor
      : null;
    let prodPages = 0;
    while (prodCursor && prodPages < MAX_DISCOUNT_ITEM_PAGES) {
      const more = await shopifyGraphql<{
        discountNode: {
          discount: Partial<Record<'customerGets' | 'customerBuys', { items?: RawDiscountItems }>> | null;
        } | null;
      }>(shop, accessToken, pageProductsQuery(field), { id: discount.id, cursor: prodCursor });
      const page = more.discountNode?.discount?.[field]?.items?.products;
      if (!page) break;
      for (const n of page.nodes ?? []) productSet.add(n.id);
      prodCursor = page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
      prodPages += 1;
    }

    let varCursor = items.productVariants?.pageInfo?.hasNextPage
      ? items.productVariants.pageInfo.endCursor
      : null;
    let varPages = 0;
    while (varCursor && varPages < MAX_DISCOUNT_ITEM_PAGES) {
      const more = await shopifyGraphql<{
        discountNode: {
          discount: Partial<Record<'customerGets' | 'customerBuys', { items?: RawDiscountItems }>> | null;
        } | null;
      }>(shop, accessToken, pageVariantsQuery(field), { id: discount.id, cursor: varCursor });
      const page = more.discountNode?.discount?.[field]?.items?.productVariants;
      if (!page) break;
      for (const n of page.nodes ?? []) variantSet.add(n.id);
      varCursor = page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
      varPages += 1;
    }
  }

  discount.productIds = Array.from(productSet);
  discount.variantIds = Array.from(variantSet);
}

export async function fetchShopifyMarginAuditDiscounts(
  shop: string,
  accessToken: string,
  shopCurrency = 'USD',
): Promise<{ discounts: StoreDiscount[]; collectionMembership: CollectionMembershipMap }> {
  interface DiscountNodesQuery {
    discountNodes: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ id: string; discount: RawDiscountUnion | null }>;
    };
  }

  const discounts: StoreDiscount[] = [];
  const collectionTitles: Record<string, string> = {};
  const referencedCollectionIds = new Set<string>();
  const paginatedDiscounts: Array<{ discount: StoreDiscount; raw: RawDiscountUnion }> = [];
  let cursor: string | null = null;
  let pageCount = 0;

  try {
    do {
      const data: DiscountNodesQuery = await shopifyGraphql<DiscountNodesQuery>(
        shop,
        accessToken,
        FETCH_STORE_DISCOUNTS_QUERY,
        { cursor },
      );
      for (const node of data.discountNodes.nodes) {
        if (!node.discount) continue;
        const parsed = parseRawDiscountNode(node.id, node.discount, shopCurrency, collectionTitles);
        if (!parsed) continue;
        discounts.push(parsed);
        for (const cid of parsed.collectionIds) referencedCollectionIds.add(cid);
        const getsItems = node.discount.customerGets?.items;
        const buysItems = node.discount.customerBuys?.items;
        if (
          getsItems?.products?.pageInfo?.hasNextPage ||
          getsItems?.productVariants?.pageInfo?.hasNextPage ||
          buysItems?.products?.pageInfo?.hasNextPage ||
          buysItems?.productVariants?.pageInfo?.hasNextPage
        ) {
          paginatedDiscounts.push({ discount: parsed, raw: node.discount });
        }
      }
      pageCount += 1;
      cursor =
        pageCount < MAX_DISCOUNT_PAGES && data.discountNodes.pageInfo.hasNextPage
          ? data.discountNodes.pageInfo.endCursor
          : null;
    } while (cursor);

    for (const entry of paginatedDiscounts) {
      await hydrateRemainingDiscountItems(shop, accessToken, entry.discount, entry.raw);
    }
  } catch (err) {
    const missing = detectMissingScope(err, 'read_discounts');
    if (missing) throw missing;
    throw err;
  }

  const collectionMembership = await fetchCollectionProductMemberships(
    shop,
    accessToken,
    Array.from(referencedCollectionIds),
    collectionTitles,
  );

  return { discounts, collectionMembership };
}

export function autoDiscountToStoreDiscount(
  d: AutoDiscount,
  currencyCode = 'USD',
): StoreDiscount {
  const isBxgy = d.category === 'bxgy' || d.valueType === 'bxgy';
  const kind: MarginAuditDiscountKind = isBxgy
    ? 'bxgy'
    : d.scope === 'all'
      ? 'order'
      : 'product';
  const valueType: StoreDiscount['valueType'] = isBxgy ? 'bxgy' : d.valueType;
  return {
    id: d.id,
    title: d.title,
    code: d.code ?? null,
    kind,
    type: d.method === 'code' ? 'code' : 'automatic',
    status: d.status,
    startsAt: d.startsAt ?? null,
    endsAt: d.endsAt ?? null,
    valueType,
    value: isBxgy ? 0 : d.value,
    valueCurrency: valueType === 'amount' ? currencyCode : null,
    valueLabel: formatDiscountValueLabel(valueType, d.value, currencyCode),
    allItems: d.scope === 'all',
    productIds: d.productIds ?? [],
    variantIds: [],
    collectionIds: d.collections ?? [],
    combinesWith: d.combinesWith,
  };
}

export function normalizeMarginAuditAssumptions(
  input?: MarginAuditScanOptions,
): MarginAuditAssumptions {
  const feePct = input?.feePct === undefined ? 2.9 : Number(input.feePct);
  const fixedFee = input?.fixedFee === undefined ? 0.3 : Number(input.fixedFee);
  const shippingCost = input?.shippingCost === undefined ? 0 : Number(input.shippingCost);
  const minMarginPct = input?.minMarginPct === undefined ? 20 : Number(input.minMarginPct);
  const includeScheduled = Boolean(input?.includeScheduled);
  const rounding: MarginAuditRounding = input?.rounding === '99' ? '99' : 'none';

  if (!Number.isFinite(feePct) || feePct < 0 || feePct >= 99) {
    throw new ValidationError('feePct must be a finite number between 0 and 98.99');
  }
  if (!Number.isFinite(fixedFee) || fixedFee < 0) {
    throw new ValidationError('fixedFee must be a non-negative finite number');
  }
  if (!Number.isFinite(shippingCost) || shippingCost < 0) {
    throw new ValidationError('shippingCost must be a non-negative finite number');
  }
  if (!Number.isFinite(minMarginPct) || minMarginPct < 0 || minMarginPct >= 99) {
    throw new ValidationError('minMarginPct must be a finite number between 0 and 98.99');
  }
  if (feePct + minMarginPct >= 99) {
    throw new ValidationError('feePct + minMarginPct must be less than 99');
  }
  if (input?.rounding !== undefined && input.rounding !== 'none' && input.rounding !== '99') {
    throw new ValidationError('rounding must be "none" or "99"');
  }

  return {
    feePct,
    fixedFee,
    shippingCost,
    minMarginPct,
    includeScheduled,
    rounding,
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

// Build bounded mutually-combinable subsets within a single discount class (product or order)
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

  // Always include every standalone discount
  for (const d of sorted) {
    addStack([d]);
  }

  // Bounded exact mutual cliques among top combinable candidates
  const selfCombinable = sorted.filter((d) => allowsKind(d, d.kind));
  const pool = selfCombinable.slice(0, MAX_CLASS_CANDIDATES);

  function searchCliques(startIdx: number, current: StoreDiscount[]): void {
    if (current.length >= 2) {
      addStack([...current]);
    }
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

  // Greedy full-class clique fallback when a store has > MAX_CLASS_CANDIDATES combinable rules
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
      const ok =
        prods.every((p) => canDiscountsCombine(p, s)) &&
        ords.every((o) => canDiscountsCombine(o, s));
      if (ok) return s;
    }
    return null;
  };

  const candidates: CandidateStack[] = [];

  // Baseline (no product/order discount, optional free shipping)
  candidates.push({
    productDiscounts: [],
    orderDiscounts: [],
    shippingDiscount: orderedShipping[0] ?? null,
  });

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

  // Cross-class stacks: product + order (must mutually allow each other)
  for (const ps of prodStacks) {
    for (const os of ordStacks) {
      const crossCompatible = ps.every((p) => os.every((o) => canDiscountsCombine(p, o)));
      if (!crossCompatible) continue;
      candidates.push({
        productDiscounts: ps,
        orderDiscounts: os,
        shippingDiscount: findCompatibleShipping(ps, os),
      });
    }
  }

  return candidates;
}

// Apply a single class's discounts: percentage rules first, then fixed amount rules (strict worst-case)
function applyClassDiscounts(
  subtotal: number,
  discounts: StoreDiscount[],
): { after: number; contributions: Array<{ discount: StoreDiscount; amount: number }> } {
  const ordered = discounts.slice().sort((a, b) => {
    if (a.valueType !== b.valueType) {
      return a.valueType === 'percentage' ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  let current = Math.max(0, subtotal);
  const contributions: Array<{ discount: StoreDiscount; amount: number }> = [];
  for (const d of ordered) {
    let amt = 0;
    if (d.valueType === 'percentage') {
      amt = current * (d.value / 100);
    } else if (d.valueType === 'amount') {
      amt = Math.min(current, d.value);
    }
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

// Compute exact minimum list price guaranteeing netMarginPct >= minMarginPct across ALL valid stacks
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
    if (totalMult <= 1e-6) {
      // A 100%-off discount makes positive margin impossible at any finite list price
      return null;
    }
    const totalFixed = ap * mo + ao;
    const shipAbsorbed = candidate.shippingDiscount ? assumptions.shippingCost : 0;
    const requiredCheckout = (unitCost + assumptions.fixedFee + shipAbsorbed) / denom;
    const requiredListPrice = (requiredCheckout + totalFixed) / totalMult;
    if (requiredListPrice > maxRawPrice) {
      maxRawPrice = requiredListPrice;
    }
  }

  if (maxRawPrice <= 0) return null;
  let safePrice = clampToCharmFloor(maxRawPrice, assumptions.rounding, currencyCode);

  // Guard against minor floating-point boundary underflow after rounding
  const decimals = getCurrencyDecimals(currencyCode);
  const step = assumptions.rounding === '99' && decimals > 0 ? 1 : 1 / 10 ** decimals;
  for (let tries = 0; tries < 3; tries++) {
    const check = selectWorstEvaluation(safePrice, candidates, assumptions, currencyCode);
    const profit = check.netRevenueAfterFees - unitCost;
    const margin =
      check.effectiveCheckoutPrice > 0 ? (profit / check.effectiveCheckoutPrice) * 100 : -100;
    if (profit >= -1e-6 && margin >= assumptions.minMarginPct - 1e-6) {
      break;
    }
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

export function runMarginAudit(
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
    if (a.riskStatus === 'loss') {
      return (a.netProfit ?? 0) - (b.netProfit ?? 0);
    }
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

function buildDraftStoreDiscount(
  draft: DiscountDraftInput,
  valueType: 'percentage' | 'amount',
  value: number,
  currencyCode: string,
): StoreDiscount {
  const method =
    draft.type === 'code'
      ? 'code'
      : draft.type === 'automatic'
        ? 'automatic'
        : draft.method === 'automatic'
          ? 'automatic'
          : 'code';
  const combinesWith = {
    productDiscounts: Boolean(draft.combinesWith?.productDiscounts),
    orderDiscounts: Boolean(draft.combinesWith?.orderDiscounts),
    shippingDiscounts: Boolean(draft.combinesWith?.shippingDiscounts),
  };
  const productIds =
    draft.scope === 'products' ? Array.from(new Set(draft.productIds ?? [])) : [];
  const collectionIds =
    draft.scope === 'collections' ? Array.from(new Set(draft.collections ?? [])) : [];

  return {
    id: '__draft_discount__',
    title: draft.title?.trim() || 'Draft discount',
    code: method === 'code' ? draft.code?.trim().toUpperCase() || 'DRAFT' : null,
    kind: 'product',
    type: method,
    status: 'ACTIVE',
    startsAt: draft.startsAt ?? null,
    endsAt: draft.endsAt ?? null,
    valueType,
    value: Math.max(0, value),
    valueCurrency: valueType === 'amount' ? currencyCode : null,
    valueLabel: formatDiscountValueLabel(valueType, Math.max(0, value), currencyCode),
    allItems: draft.scope === 'all',
    productIds,
    variantIds: [],
    collectionIds,
    combinesWith,
  };
}

function evaluateVariantForDraftDiscount(
  variant: ProductVariant,
  existingDiscounts: StoreDiscount[],
  draftDiscount: StoreDiscount,
  assumptions: MarginAuditAssumptions,
  currencyCode: string,
  collectionMembership?: CollectionMembershipMap,
): MarginAuditItem {
  const price = variant.price;
  const unitCost = variant.unitCost;

  const eligibleProducts: StoreDiscount[] = [draftDiscount];
  const eligibleOrders: StoreDiscount[] = [];
  const eligibleShipping: StoreDiscount[] = [];
  const bxgyWarnings: string[] = [];

  for (const d of existingDiscounts) {
    if (!discountMatchesVariant(d, variant, collectionMembership)) continue;
    if (d.kind === 'bxgy') {
      bxgyWarnings.push(d.code ? `${d.title} (${d.code})` : d.title);
    } else if (d.kind === 'product') {
      if (canDiscountsCombine(draftDiscount, d)) eligibleProducts.push(d);
    } else if (d.kind === 'order') {
      if (canDiscountsCombine(draftDiscount, d)) eligibleOrders.push(d);
    } else if (d.kind === 'shipping') {
      if (canDiscountsCombine(draftDiscount, d)) eligibleShipping.push(d);
    }
  }

  // Evaluate only checkout stacks that actually include the proposed draft discount.
  const allCandidates = buildValidCandidateStacks(
    eligibleProducts,
    eligibleOrders,
    eligibleShipping,
    price,
  );
  const draftCandidates = allCandidates.filter((c) =>
    c.productDiscounts.some((d) => d.id === draftDiscount.id),
  );
  const candidates =
    draftCandidates.length > 0
      ? draftCandidates
      : [{ productDiscounts: [draftDiscount], orderDiscounts: [], shippingDiscount: null }];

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
    recommendedSafePrice: null,
  };
}

export function simulateDraftDiscount(
  variants: ProductVariant[],
  existingDiscounts: StoreDiscount[],
  draft: DiscountDraftInput,
  currencyCode = 'USD',
  collectionMembership?: CollectionMembershipMap,
): DiscountSimulationResult {
  const assumptions = normalizeMarginAuditAssumptions({
    feePct: draft.feePct,
    fixedFee: draft.fixedFee,
    shippingCost: draft.shippingCost,
    minMarginPct: draft.minMarginPct,
    includeScheduled: draft.includeScheduled,
  });

  const includedExisting = existingDiscounts.filter(
    (d) => d.status === 'ACTIVE' || (assumptions.includeScheduled && d.status === 'SCHEDULED'),
  );

  const productIdSet = new Set(draft.productIds ?? []);
  const collectionSet = new Set(draft.collections ?? []);
  const targetVariants = variants.filter((v) => {
    if (draft.scope === 'all') return true;
    if (draft.scope === 'products') return productIdSet.has(v.productId);
    if (draft.scope === 'collections') {
      return v.collections.some((c) => collectionSet.has(c));
    }
    return false;
  });

  const buyQty = Math.max(1, Math.round(Number(draft.buyQuantity ?? 1) || 1));
  const getQty = Math.max(1, Math.round(Number(draft.getQuantity ?? 1) || 1));
  const getPct = Math.max(0, Math.min(100, Number(draft.getDiscountPct ?? 100) || 0));

  let draftEvalType: 'percentage' | 'amount' = 'percentage';
  let draftEvalValue = 0;
  let effectiveDraftPct = 0;

  if (draft.type === 'bxgy') {
    effectiveDraftPct = Number((((getQty * (getPct / 100)) / (buyQty + getQty)) * 100).toFixed(2));
    draftEvalType = 'percentage';
    draftEvalValue = effectiveDraftPct;
  } else if (draft.valueType === 'amount') {
    draftEvalType = 'amount';
    draftEvalValue = Math.max(0, Number(draft.value) || 0);
    const priced = targetVariants.filter((v) => v.price > 0);
    effectiveDraftPct =
      priced.length > 0
        ? Number(
            (
              (priced.reduce((sum, v) => sum + Math.min(v.price, draftEvalValue) / v.price, 0) /
                priced.length) *
              100
            ).toFixed(2),
          )
        : 0;
  } else {
    draftEvalType = 'percentage';
    draftEvalValue = Math.max(0, Math.min(100, Number(draft.value) || 0));
    effectiveDraftPct = Number(draftEvalValue.toFixed(2));
  }

  const draftDiscount = buildDraftStoreDiscount(draft, draftEvalType, draftEvalValue, currencyCode);

  const evaluated = targetVariants.map((v) =>
    evaluateVariantForDraftDiscount(
      v,
      includedExisting,
      draftDiscount,
      assumptions,
      currencyCode,
      collectionMembership,
    ),
  );

  let costedItemCount = 0;
  let missingCostCount = 0;
  let safeItemCount = 0;
  let lossMakingItemCount = 0;
  let belowFloorItemCount = 0;
  let worstCaseMarginPct: number | null = null;
  let minNetProfit = 0;

  const atRiskRaw: MarginAuditItem[] = [];
  for (const item of evaluated) {
    if (item.unitCost === null || item.netProfit === null || item.netMarginPct === null) {
      missingCostCount += 1;
      continue;
    }
    costedItemCount += 1;
    if (worstCaseMarginPct === null || item.netMarginPct < worstCaseMarginPct) {
      worstCaseMarginPct = item.netMarginPct;
    }
    if (item.netProfit < -1e-6) {
      lossMakingItemCount += 1;
      if (item.netProfit < minNetProfit) minNetProfit = item.netProfit;
      atRiskRaw.push(item);
    } else {
      safeItemCount += 1;
      if (item.netMarginPct < assumptions.minMarginPct - 1e-6) {
        belowFloorItemCount += 1;
        atRiskRaw.push(item);
      }
    }
  }

  atRiskRaw.sort((a, b) => {
    const aLoss = (a.netProfit ?? 0) < -1e-6 ? 0 : 1;
    const bLoss = (b.netProfit ?? 0) < -1e-6 ? 0 : 1;
    if (aLoss !== bLoss) return aLoss - bLoss;
    if (aLoss === 0) return (a.netProfit ?? 0) - (b.netProfit ?? 0);
    return (a.netMarginPct ?? 0) - (b.netMarginPct ?? 0);
  });

  const sampleAtRiskItems: DiscountSimulationRiskItem[] = atRiskRaw.slice(0, 8).map((item) => ({
    variantId: item.variantId,
    productId: item.productId,
    title: item.title,
    variantTitle: item.variantTitle,
    sku: item.sku,
    price: item.price,
    unitCost: item.unitCost ?? 0,
    effectiveCheckoutPrice: item.effectiveCheckoutPrice,
    netProfit: item.netProfit ?? 0,
    netMarginPct: item.netMarginPct ?? 0,
    stackedWith: item.worstCaseStack
      .filter((s) => s.id !== '__draft_discount__')
      .map((s) => (s.code ? `${s.title} (${s.code})` : s.title)),
  }));

  const costedVariants = targetVariants.filter((v) => v.unitCost !== null);
  let recommendedSafeMaxPct: number | null = null;
  let recommendedSafeMaxAmount: number | null = null;

  if (costedVariants.length > 0) {
    const hasLossAt = (valType: 'percentage' | 'amount', val: number): boolean => {
      const candidateDraft = buildDraftStoreDiscount(draft, valType, val, currencyCode);
      for (const v of costedVariants) {
        const res = evaluateVariantForDraftDiscount(
          v,
          includedExisting,
          candidateDraft,
          assumptions,
          currencyCode,
          collectionMembership,
        );
        if (res.netProfit !== null && res.netProfit < -1e-6) return true;
      }
      return false;
    };

    let safeEffectivePct = 0;
    if (!hasLossAt('percentage', 0)) {
      if (!hasLossAt('percentage', 100)) {
        safeEffectivePct = 100;
      } else {
        let lo = 0;
        let hi = 100;
        for (let i = 0; i < 14; i++) {
          const mid = (lo + hi) / 2;
          if (hasLossAt('percentage', mid)) hi = mid;
          else lo = mid;
        }
        safeEffectivePct = Math.floor(lo);
        while (safeEffectivePct > 0 && hasLossAt('percentage', safeEffectivePct)) {
          safeEffectivePct -= 1;
        }
      }
    }

    if (draft.type === 'bxgy') {
      let maxGetPct = Math.min(100, Math.floor((safeEffectivePct * (buyQty + getQty)) / getQty));
      while (
        maxGetPct > 0 &&
        hasLossAt('percentage', ((getQty * (maxGetPct / 100)) / (buyQty + getQty)) * 100)
      ) {
        maxGetPct -= 1;
      }
      recommendedSafeMaxPct = Math.max(0, maxGetPct);
    } else {
      recommendedSafeMaxPct = safeEffectivePct;
      if (draft.valueType === 'amount') {
        const maxPrice = Math.max(...costedVariants.map((v) => v.price), 0);
        const decimals = getCurrencyDecimals(currencyCode);
        const factor = 10 ** decimals;
        if (maxPrice <= 0 || hasLossAt('amount', 0)) {
          recommendedSafeMaxAmount = 0;
        } else {
          let lo = 0;
          let hi = maxPrice;
          for (let i = 0; i < 16; i++) {
            const mid = (lo + hi) / 2;
            if (hasLossAt('amount', mid)) hi = mid;
            else lo = mid;
          }
          let safeAmt = Math.floor(lo * factor) / factor;
          const step = 1 / factor;
          while (safeAmt > 0 && hasLossAt('amount', safeAmt)) {
            safeAmt = Math.max(0, Math.round((safeAmt - step) * factor) / factor);
          }
          recommendedSafeMaxAmount = safeAmt;
        }
      }
    }
  }

  return {
    simulatedAt: new Date().toISOString(),
    currencyCode,
    affectedItemCount: targetVariants.length,
    costedItemCount,
    missingCostCount,
    safeItemCount,
    lossMakingItemCount,
    belowFloorItemCount,
    worstCaseMarginPct,
    worstUnitLoss:
      minNetProfit < 0 ? roundNonNegativeMoney(Math.abs(minNetProfit), currencyCode) : 0,
    recommendedSafeMaxPct,
    recommendedSafeMaxAmount,
    effectiveDraftPct,
    sampleAtRiskItems,
    assumptions,
  };
}
