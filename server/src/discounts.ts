import { formatMoneyAmount } from './engine.js';
import { detectMissingScope, shopifyGraphql } from './shopify.js';
import {
  ValidationError,
  type AutoDiscount,
  type CreateAutoDiscountInput,
  type DiscountDeliveryMethod,
  type DiscountDraftInput,
} from './types.js';

interface RawDiscountItems {
  __typename?: string;
  allItems?: boolean;
  products?: { nodes?: Array<{ id: string }> };
  collections?: { nodes?: Array<{ id: string; title?: string }> };
}

interface RawDiscountNode {
  __typename?: string;
  title?: string;
  status?: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
  startsAt?: string;
  endsAt?: string | null;
  summary?: string;
  codes?: { nodes?: Array<{ code: string }> };
  combinesWith?: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  customerBuys?: {
    value?: { __typename?: string; quantity?: string } | null;
    items?: RawDiscountItems | null;
  } | null;
  customerGets?: {
    value?:
      | { __typename: 'DiscountPercentage'; percentage: number }
      | {
          __typename: 'DiscountAmount';
          amount: { amount: string; currencyCode: string };
          appliesOnEachItem?: boolean;
        }
      | {
          __typename: 'DiscountOnQuantity';
          quantity?: { quantity: string } | null;
          effect?: { __typename?: string; percentage?: number } | null;
        }
      | null;
    items?: RawDiscountItems | null;
  } | null;
}

const ITEMS_SELECTION = `
  __typename
  ... on AllDiscountItems {
    allItems
  }
  ... on DiscountProducts {
    products(first: 250) {
      nodes { id }
    }
  }
  ... on DiscountCollections {
    collections(first: 50) {
      nodes { id title }
    }
  }
`;

const BASIC_BODY_FIELDS = `
  title
  status
  startsAt
  endsAt
  summary
  combinesWith {
    productDiscounts
    orderDiscounts
    shippingDiscounts
  }
  customerGets {
    value {
      __typename
      ... on DiscountPercentage {
        percentage
      }
      ... on DiscountAmount {
        amount {
          amount
          currencyCode
        }
        appliesOnEachItem
      }
    }
    items { ${ITEMS_SELECTION} }
  }
`;

const BXGY_BODY_FIELDS = `
  title
  status
  startsAt
  endsAt
  summary
  combinesWith {
    productDiscounts
    orderDiscounts
    shippingDiscounts
  }
  customerBuys {
    value {
      __typename
      ... on DiscountQuantity {
        quantity
      }
    }
    items { ${ITEMS_SELECTION} }
  }
  customerGets {
    value {
      __typename
      ... on DiscountOnQuantity {
        quantity {
          quantity
        }
        effect {
          __typename
          ... on DiscountPercentage {
            percentage
          }
        }
      }
    }
    items { ${ITEMS_SELECTION} }
  }
`;

const DISCOUNT_UNION_FIELDS = `
  __typename
  ... on DiscountAutomaticBasic {
    ${BASIC_BODY_FIELDS}
  }
  ... on DiscountCodeBasic {
    codes(first: 1) { nodes { code } }
    ${BASIC_BODY_FIELDS}
  }
  ... on DiscountAutomaticBxgy {
    ${BXGY_BODY_FIELDS}
  }
  ... on DiscountCodeBxgy {
    codes(first: 1) { nodes { code } }
    ${BXGY_BODY_FIELDS}
  }
`;

export function buildDiscountShareUrl(shop: string, code?: string | null): string | null {
  const cleanCode = code?.trim();
  if (!cleanCode) return null;
  const host = shop.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `https://${host}/discount/${encodeURIComponent(cleanCode)}`;
}

function extractScopeFromItems(items?: RawDiscountItems | null): {
  scope: AutoDiscount['scope'];
  productIds: string[];
  collections: string[];
} {
  if (!items || items.__typename === 'AllDiscountItems' || items.allItems) {
    return { scope: 'all', productIds: [], collections: [] };
  }
  if (items.__typename === 'DiscountProducts') {
    return {
      scope: 'products',
      productIds: (items.products?.nodes ?? []).map((p) => p.id),
      collections: [],
    };
  }
  if (items.__typename === 'DiscountCollections') {
    return {
      scope: 'collections',
      productIds: [],
      collections: (items.collections?.nodes ?? [])
        .map((c) => c.title || c.id)
        .filter(Boolean),
    };
  }
  return { scope: 'all', productIds: [], collections: [] };
}

function mapDiscountNode(
  id: string,
  d: RawDiscountNode,
  shop: string,
): AutoDiscount | null {
  const typename = d.__typename;
  if (
    typename !== 'DiscountAutomaticBasic' &&
    typename !== 'DiscountCodeBasic' &&
    typename !== 'DiscountAutomaticBxgy' &&
    typename !== 'DiscountCodeBxgy'
  ) {
    return null;
  }

  const isCode = typename === 'DiscountCodeBasic' || typename === 'DiscountCodeBxgy';
  const isBxgy = typename === 'DiscountAutomaticBxgy' || typename === 'DiscountCodeBxgy';
  const code = isCode ? d.codes?.nodes?.[0]?.code?.trim() || null : null;
  const combinesWith = d.combinesWith ?? {
    productDiscounts: false,
    orderDiscounts: false,
    shippingDiscounts: false,
  };

  if (isBxgy) {
    const itemsScope = extractScopeFromItems(d.customerGets?.items ?? d.customerBuys?.items);
    const buyQuantity = Number(d.customerBuys?.value?.quantity ?? 1) || 1;
    const val = d.customerGets?.value;
    const getQuantity =
      val && val.__typename === 'DiscountOnQuantity'
        ? Number(val.quantity?.quantity ?? 1) || 1
        : 1;
    const getDiscountPct =
      val &&
      val.__typename === 'DiscountOnQuantity' &&
      val.effect?.__typename === 'DiscountPercentage' &&
      typeof val.effect.percentage === 'number'
        ? Number((val.effect.percentage * 100).toFixed(2))
        : 100;

    return {
      id,
      title: d.title || code || 'Buy X Get Y',
      status: d.status ?? 'ACTIVE',
      valueType: 'bxgy',
      value: getDiscountPct,
      scope: itemsScope.scope,
      productIds: itemsScope.productIds,
      productCount: itemsScope.productIds.length,
      collections: itemsScope.collections,
      startsAt: d.startsAt ?? new Date().toISOString(),
      endsAt: d.endsAt ?? null,
      combinesWith,
      summary:
        d.summary ||
        `Buy ${buyQuantity} get ${getQuantity} ${getDiscountPct >= 100 ? 'free' : `${getDiscountPct}% off`}`,
      method: isCode ? 'code' : 'automatic',
      category: 'bxgy',
      code,
      shareUrl: buildDiscountShareUrl(shop, code),
      buyQuantity,
      getQuantity,
      getDiscountPct,
    };
  }

  if (!d.customerGets?.value) return null;
  const val = d.customerGets.value;
  if (val.__typename !== 'DiscountPercentage' && val.__typename !== 'DiscountAmount') {
    return null;
  }
  const valueType: 'percentage' | 'amount' =
    val.__typename === 'DiscountPercentage' ? 'percentage' : 'amount';
  const value =
    val.__typename === 'DiscountPercentage'
      ? Number((val.percentage * 100).toFixed(2))
      : Number(val.amount.amount);

  const itemsScope = extractScopeFromItems(d.customerGets.items);

  return {
    id,
    title: d.title || code || 'Discount',
    status: d.status ?? 'ACTIVE',
    valueType,
    value,
    scope: itemsScope.scope,
    productIds: itemsScope.productIds,
    productCount: itemsScope.productIds.length,
    collections: itemsScope.collections,
    startsAt: d.startsAt ?? new Date().toISOString(),
    endsAt: d.endsAt ?? null,
    combinesWith,
    summary: d.summary || '',
    method: isCode ? 'code' : 'automatic',
    category: 'basic',
    code,
    shareUrl: buildDiscountShareUrl(shop, code),
  };
}

export function summarizeAutoDiscount(
  input: CreateAutoDiscountInput,
  currencyCode = 'USD',
): string {
  const code = (currencyCode || 'USD').toUpperCase();
  const formattedAmount = formatMoneyAmount(input.value, code);
  const amountLabel = code === 'USD' ? `$${formattedAmount}` : `${formattedAmount} ${code}`;
  const valueText =
    input.valueType === 'percentage' ? `${input.value}% off` : `${amountLabel} off each item`;
  const scopeText =
    input.scope === 'all'
      ? 'all products'
      : `${Array.from(new Set(input.productIds)).length} product(s)`;
  return `${valueText} on ${scopeText}`;
}

export function summarizeDiscountDraft(
  input: DiscountDraftInput,
  currencyCode = 'USD',
): string {
  const scopeText =
    input.scope === 'all'
      ? 'all products'
      : input.scope === 'collections'
        ? `${Array.from(new Set(input.collections ?? [])).length} collection(s)`
        : `${Array.from(new Set(input.productIds ?? [])).length} product(s)`;

  if (input.type === 'bxgy') {
    const buyQty = Math.max(1, Math.round(Number(input.buyQuantity ?? 1) || 1));
    const getQty = Math.max(1, Math.round(Number(input.getQuantity ?? 1) || 1));
    const getPct = Math.max(0, Math.min(100, Number(input.getDiscountPct ?? 100) || 100));
    const reward = getPct >= 100 ? 'free' : `${getPct}% off`;
    return `Buy ${buyQty}, get ${getQty} ${reward} on ${scopeText}`;
  }

  const code = (currencyCode || 'USD').toUpperCase();
  const formattedAmount = formatMoneyAmount(input.value, code);
  const amountLabel = code === 'USD' ? `$${formattedAmount}` : `${formattedAmount} ${code}`;
  const valueText =
    input.valueType === 'percentage' ? `${input.value}% off` : `${amountLabel} off each item`;
  return `${valueText} on ${scopeText}`;
}

async function resolveShopifyCollectionIds(
  shop: string,
  accessToken: string,
  collectionTitles: string[],
): Promise<string[]> {
  const wanted = new Set(collectionTitles.map((c) => c.trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return [];

  // Already GIDs
  const directGids = collectionTitles.filter((c) => c.startsWith('gid://shopify/Collection/'));
  if (directGids.length === collectionTitles.length) return directGids;

  const query = `
    query ResolveCollections($cursor: String) {
      collections(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { id title }
      }
    }
  `;

  interface CollectionsQuery {
    collections: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ id: string; title: string }>;
    };
  }

  const resolved = new Set<string>(directGids);
  let cursor: string | null = null;
  let pages = 0;

  try {
    do {
      const data: CollectionsQuery = await shopifyGraphql<CollectionsQuery>(
        shop,
        accessToken,
        query,
        { cursor },
      );
      for (const c of data.collections.nodes) {
        if (wanted.has(c.title.trim().toLowerCase())) {
          resolved.add(c.id);
        }
      }
      pages += 1;
      cursor =
        pages < 5 && data.collections.pageInfo.hasNextPage
          ? data.collections.pageInfo.endCursor
          : null;
    } while (cursor && resolved.size < wanted.size);
  } catch (err) {
    const missing = detectMissingScope(err, 'read_products');
    if (missing) throw missing;
    throw err;
  }

  return Array.from(resolved);
}

export async function fetchShopifyAutoDiscounts(
  shop: string,
  accessToken: string,
  options?: { activeOnly?: boolean },
): Promise<AutoDiscount[]> {
  const query = `
    query FetchStoreDiscounts($cursor: String, $query: String) {
      discountNodes(first: 50, after: $cursor, query: $query) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          discount {
            ${DISCOUNT_UNION_FIELDS}
          }
        }
      }
    }
  `;

  interface DiscountsQuery {
    discountNodes: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ id: string; discount: RawDiscountNode | null }>;
    };
  }

  const out: AutoDiscount[] = [];
  const seenIds = new Set<string>();

  const fetchFiltered = async (filterQuery: string, maxPages: number) => {
    let cursor: string | null = null;
    let pages = 0;
    do {
      const data: DiscountsQuery = await shopifyGraphql<DiscountsQuery>(
        shop,
        accessToken,
        query,
        { cursor, query: filterQuery },
      );
      for (const node of data.discountNodes.nodes) {
        if (!node.discount || seenIds.has(node.id)) continue;
        const mapped = mapDiscountNode(node.id, node.discount, shop);
        if (mapped) {
          seenIds.add(node.id);
          out.push(mapped);
        }
      }
      pages += 1;
      cursor =
        pages < maxPages && data.discountNodes.pageInfo.hasNextPage
          ? data.discountNodes.pageInfo.endCursor
          : null;
    } while (cursor);
  };

  try {
    // Always fetch active/scheduled discounts first so expired history never truncates live caps.
    await fetchFiltered('status:active OR status:scheduled', 20);
    if (!options?.activeOnly) {
      await fetchFiltered('status:expired', 4);
    }
  } catch (err) {
    const missing = detectMissingScope(err, 'read_discounts');
    if (missing) throw missing;
    throw err;
  }

  return out;
}

export async function fetchShopifyDiscountKind(
  shop: string,
  accessToken: string,
  id: string,
): Promise<{ method: DiscountDeliveryMethod; category: 'basic' | 'bxgy' } | null> {
  const query = `
    query FetchDiscountKind($id: ID!) {
      discountNode(id: $id) {
        discount {
          __typename
        }
      }
    }
  `;

  interface DiscountKindQuery {
    discountNode: { discount: { __typename?: string } | null } | null;
  }

  try {
    const data = await shopifyGraphql<DiscountKindQuery>(shop, accessToken, query, { id });
    const typename = data.discountNode?.discount?.__typename;
    if (typename === 'DiscountCodeBasic') return { method: 'code', category: 'basic' };
    if (typename === 'DiscountCodeBxgy') return { method: 'code', category: 'bxgy' };
    if (typename === 'DiscountAutomaticBasic') return { method: 'automatic', category: 'basic' };
    if (typename === 'DiscountAutomaticBxgy') return { method: 'automatic', category: 'bxgy' };
    return null;
  } catch (err) {
    const missing = detectMissingScope(err, 'read_discounts');
    if (missing) throw missing;
    throw err;
  }
}

export async function createShopifyDiscount(
  shop: string,
  accessToken: string,
  input: DiscountDraftInput,
  currencyCode = 'USD',
  fallbackAllProductIds: string[] = [],
): Promise<AutoDiscount> {
  const title = (input.title ?? '').trim();
  if (!title) throw new ValidationError('Discount title is required');

  const method: DiscountDeliveryMethod =
    input.type === 'code'
      ? 'code'
      : input.type === 'automatic'
        ? 'automatic'
        : input.method === 'automatic'
          ? 'automatic'
          : 'code';
  const code = method === 'code' ? (input.code ?? '').trim().toUpperCase() : null;
  if (method === 'code' && !code) {
    throw new ValidationError('Enter a discount code for code-based promotions');
  }

  const startsAtIso = new Date(input.startsAt ?? Date.now()).toISOString();
  const endsAtIso = input.endsAt ? new Date(input.endsAt).toISOString() : null;
  const combinesWith = {
    productDiscounts: Boolean(input.combinesWith?.productDiscounts),
    orderDiscounts: Boolean(input.combinesWith?.orderDiscounts),
    shippingDiscounts: Boolean(input.combinesWith?.shippingDiscounts),
  };

  const uniqueProductIds = Array.from(new Set(input.productIds ?? []));
  const uniqueCollections = Array.from(new Set(input.collections ?? []));

  let itemsPayload: Record<string, unknown>;
  if (input.scope === 'products') {
    if (uniqueProductIds.length === 0) {
      throw new ValidationError('Select at least one product when discount scope is specific products');
    }
    if (uniqueProductIds.length > 250) {
      throw new ValidationError(
        `Discounts support up to 250 specific products (${uniqueProductIds.length} selected). Narrow your selection or choose a collection.`,
      );
    }
    itemsPayload = { products: { productsToAdd: uniqueProductIds } };
  } else if (input.scope === 'collections') {
    if (uniqueCollections.length === 0) {
      throw new ValidationError('Select at least one collection when discount scope is specific collections');
    }
    const collectionGids = await resolveShopifyCollectionIds(shop, accessToken, uniqueCollections);
    if (collectionGids.length === 0) {
      throw new ValidationError('Could not match the selected collections in Shopify');
    }
    itemsPayload = { collections: { add: collectionGids } };
  } else if (input.type === 'bxgy') {
    // Shopify Buy X Get Y requires explicit product or collection targets rather than all: true.
    const allIds = Array.from(new Set(fallbackAllProductIds));
    if (allIds.length === 0) {
      throw new ValidationError('Select specific products or collections for Buy X Get Y discounts');
    }
    if (allIds.length > 250) {
      throw new ValidationError(
        'Buy X Get Y discounts require selecting specific products (up to 250) or collections for stores with more than 250 products.',
      );
    }
    itemsPayload = { products: { productsToAdd: allIds } };
  } else {
    itemsPayload = { all: true };
  }

  try {
    if (input.type === 'bxgy') {
      const buyQty = Math.max(1, Math.round(Number(input.buyQuantity ?? 1)));
      const getQty = Math.max(1, Math.round(Number(input.getQuantity ?? 1)));
      const getPct = Math.max(1, Math.min(100, Number(input.getDiscountPct ?? 100)));
      const customerBuys = {
        value: { quantity: String(buyQty) },
        items: itemsPayload,
      };
      const customerGets = {
        value: {
          discountOnQuantity: {
            quantity: String(getQty),
            effect: { percentage: Number((getPct / 100).toFixed(4)) },
          },
        },
        items: itemsPayload,
      };

      if (method === 'code') {
        const mutation = `
          mutation DiscountCodeBxgyCreate($bxgyCodeDiscount: DiscountCodeBxgyInput!) {
            discountCodeBxgyCreate(bxgyCodeDiscount: $bxgyCodeDiscount) {
              codeDiscountNode {
                id
                codeDiscount { ${DISCOUNT_UNION_FIELDS} }
              }
              userErrors { field message }
            }
          }
        `;
        const res = await shopifyGraphql<{
          discountCodeBxgyCreate: {
            codeDiscountNode: { id: string; codeDiscount: RawDiscountNode | null } | null;
            userErrors: Array<{ field: string[]; message: string }>;
          };
        }>(shop, accessToken, mutation, {
          bxgyCodeDiscount: {
            title,
            code,
            startsAt: startsAtIso,
            endsAt: endsAtIso,
            combinesWith,
            context: { all: 'ALL' },
            customerBuys,
            customerGets,
          },
        });
        const payload = res.discountCodeBxgyCreate;
        if (payload.userErrors.length > 0 || !payload.codeDiscountNode) {
          throw new ValidationError(
            payload.userErrors.map((e) => e.message).join('; ') || 'Discount creation failed',
            422,
          );
        }
        const mapped = payload.codeDiscountNode.codeDiscount
          ? mapDiscountNode(payload.codeDiscountNode.id, payload.codeDiscountNode.codeDiscount, shop)
          : null;
        return (
          mapped ?? {
            id: payload.codeDiscountNode.id,
            title,
            status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
            valueType: 'bxgy',
            value: getPct,
            scope: input.scope,
            productIds: uniqueProductIds,
            productCount: uniqueProductIds.length,
            collections: uniqueCollections,
            startsAt: startsAtIso,
            endsAt: endsAtIso,
            combinesWith,
            summary: summarizeDiscountDraft(input, currencyCode),
            method: 'code',
            category: 'bxgy',
            code,
            shareUrl: buildDiscountShareUrl(shop, code),
            buyQuantity: buyQty,
            getQuantity: getQty,
            getDiscountPct: getPct,
          }
        );
      }

      const mutation = `
        mutation DiscountAutomaticBxgyCreate($automaticBxgyDiscount: DiscountAutomaticBxgyInput!) {
          discountAutomaticBxgyCreate(automaticBxgyDiscount: $automaticBxgyDiscount) {
            automaticDiscountNode {
              id
              automaticDiscount { ${DISCOUNT_UNION_FIELDS} }
            }
            userErrors { field message }
          }
        }
      `;
      const res = await shopifyGraphql<{
        discountAutomaticBxgyCreate: {
          automaticDiscountNode: { id: string; automaticDiscount: RawDiscountNode | null } | null;
          userErrors: Array<{ field: string[]; message: string }>;
        };
      }>(shop, accessToken, mutation, {
        automaticBxgyDiscount: {
          title,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          combinesWith,
          customerBuys,
          customerGets,
        },
      });
      const payload = res.discountAutomaticBxgyCreate;
      if (payload.userErrors.length > 0 || !payload.automaticDiscountNode) {
        throw new ValidationError(
          payload.userErrors.map((e) => e.message).join('; ') || 'Discount creation failed',
          422,
        );
      }
      const mapped = payload.automaticDiscountNode.automaticDiscount
        ? mapDiscountNode(
            payload.automaticDiscountNode.id,
            payload.automaticDiscountNode.automaticDiscount,
            shop,
          )
        : null;
      return (
        mapped ?? {
          id: payload.automaticDiscountNode.id,
          title,
          status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
          valueType: 'bxgy',
          value: getPct,
          scope: input.scope,
          productIds: uniqueProductIds,
          productCount: uniqueProductIds.length,
          collections: uniqueCollections,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          combinesWith,
          summary: summarizeDiscountDraft(input, currencyCode),
          method: 'automatic',
          category: 'bxgy',
          code: null,
          shareUrl: null,
          buyQuantity: buyQty,
          getQuantity: getQty,
          getDiscountPct: getPct,
        }
      );
    }

    const customerGets = {
      value:
        input.valueType === 'percentage'
          ? { percentage: Number((input.value / 100).toFixed(4)) }
          : {
              discountAmount: {
                amount: formatMoneyAmount(input.value, currencyCode),
                appliesOnEachItem: true,
              },
            },
      items: itemsPayload,
    };

    if (method === 'code') {
      const mutation = `
        mutation DiscountCodeBasicCreate($basicCodeDiscount: DiscountCodeBasicInput!) {
          discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
            codeDiscountNode {
              id
              codeDiscount { ${DISCOUNT_UNION_FIELDS} }
            }
            userErrors { field message }
          }
        }
      `;
      const res = await shopifyGraphql<{
        discountCodeBasicCreate: {
          codeDiscountNode: { id: string; codeDiscount: RawDiscountNode | null } | null;
          userErrors: Array<{ field: string[]; message: string }>;
        };
      }>(shop, accessToken, mutation, {
        basicCodeDiscount: {
          title,
          code,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          combinesWith,
          context: { all: 'ALL' },
          customerGets,
        },
      });
      const payload = res.discountCodeBasicCreate;
      if (payload.userErrors.length > 0 || !payload.codeDiscountNode) {
        throw new ValidationError(
          payload.userErrors.map((e) => e.message).join('; ') || 'Discount creation failed',
          422,
        );
      }
      const mapped = payload.codeDiscountNode.codeDiscount
        ? mapDiscountNode(payload.codeDiscountNode.id, payload.codeDiscountNode.codeDiscount, shop)
        : null;
      return (
        mapped ?? {
          id: payload.codeDiscountNode.id,
          title,
          status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
          valueType: input.valueType,
          value: input.value,
          scope: input.scope,
          productIds: uniqueProductIds,
          productCount: uniqueProductIds.length,
          collections: uniqueCollections,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          combinesWith,
          summary: summarizeDiscountDraft(input, currencyCode),
          method: 'code',
          category: 'basic',
          code,
          shareUrl: buildDiscountShareUrl(shop, code),
        }
      );
    }

    const mutation = `
      mutation DiscountAutomaticBasicCreate($automaticBasicDiscount: DiscountAutomaticBasicInput!) {
        discountAutomaticBasicCreate(automaticBasicDiscount: $automaticBasicDiscount) {
          automaticDiscountNode {
            id
            automaticDiscount { ${DISCOUNT_UNION_FIELDS} }
          }
          userErrors { field message }
        }
      }
    `;
    const res = await shopifyGraphql<{
      discountAutomaticBasicCreate: {
        automaticDiscountNode: { id: string; automaticDiscount: RawDiscountNode | null } | null;
        userErrors: Array<{ field: string[]; message: string }>;
      };
    }>(shop, accessToken, mutation, {
      automaticBasicDiscount: {
        title,
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        combinesWith,
        customerGets,
      },
    });
    const payload = res.discountAutomaticBasicCreate;
    if (payload.userErrors.length > 0 || !payload.automaticDiscountNode) {
      throw new ValidationError(
        payload.userErrors.map((e) => e.message).join('; ') || 'Automatic discount creation failed',
        422,
      );
    }
    const mapped = payload.automaticDiscountNode.automaticDiscount
      ? mapDiscountNode(
          payload.automaticDiscountNode.id,
          payload.automaticDiscountNode.automaticDiscount,
          shop,
        )
      : null;
    return (
      mapped ?? {
        id: payload.automaticDiscountNode.id,
        title,
        status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
        valueType: input.valueType,
        value: input.value,
        scope: input.scope,
        productIds: uniqueProductIds,
        productCount: uniqueProductIds.length,
        collections: uniqueCollections,
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        combinesWith,
        summary: summarizeDiscountDraft(input, currencyCode),
        method: 'automatic',
        category: 'basic',
        code: null,
        shareUrl: null,
      }
    );
  } catch (err) {
    const missing = detectMissingScope(err, 'write_discounts');
    if (missing) throw missing;
    throw err;
  }
}

export async function createShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  input: CreateAutoDiscountInput,
  currencyCode = 'USD',
): Promise<AutoDiscount> {
  return createShopifyDiscount(
    shop,
    accessToken,
    {
      ...input,
      type: 'automatic',
      method: 'automatic',
    },
    currencyCode,
  );
}

function isCodeDiscountId(id: string, method?: DiscountDeliveryMethod): boolean {
  if (method === 'code') return true;
  if (method === 'automatic') return false;
  return id.includes('DiscountCodeNode');
}

export async function activateShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
  method?: DiscountDeliveryMethod,
): Promise<void> {
  const isCode = isCodeDiscountId(id, method);
  const mutation = isCode
    ? `
      mutation DiscountCodeActivate($id: ID!) {
        discountCodeActivate(id: $id) {
          userErrors { field message }
        }
      }
    `
    : `
      mutation DiscountAutomaticActivate($id: ID!) {
        discountAutomaticActivate(id: $id) {
          userErrors { field message }
        }
      }
    `;
  try {
    const res = await shopifyGraphql<
      Record<string, { userErrors: Array<{ field: string[]; message: string }> }>
    >(shop, accessToken, mutation, { id });
    const payload = isCode ? res.discountCodeActivate : res.discountAutomaticActivate;
    if (payload.userErrors.length > 0) {
      throw new ValidationError(payload.userErrors.map((e) => e.message).join('; '), 422);
    }
  } catch (err) {
    const missing = detectMissingScope(err, 'write_discounts');
    if (missing) throw missing;
    throw err;
  }
}

export async function deactivateShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
  method?: DiscountDeliveryMethod,
): Promise<void> {
  const isCode = isCodeDiscountId(id, method);
  const mutation = isCode
    ? `
      mutation DiscountCodeDeactivate($id: ID!) {
        discountCodeDeactivate(id: $id) {
          userErrors { field message }
        }
      }
    `
    : `
      mutation DiscountAutomaticDeactivate($id: ID!) {
        discountAutomaticDeactivate(id: $id) {
          userErrors { field message }
        }
      }
    `;
  try {
    const res = await shopifyGraphql<
      Record<string, { userErrors: Array<{ field: string[]; message: string }> }>
    >(shop, accessToken, mutation, { id });
    const payload = isCode ? res.discountCodeDeactivate : res.discountAutomaticDeactivate;
    if (payload.userErrors.length > 0) {
      throw new ValidationError(payload.userErrors.map((e) => e.message).join('; '), 422);
    }
  } catch (err) {
    const missing = detectMissingScope(err, 'write_discounts');
    if (missing) throw missing;
    throw err;
  }
}

export async function deleteShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
  method?: DiscountDeliveryMethod,
): Promise<void> {
  const isCode = isCodeDiscountId(id, method);
  const mutation = isCode
    ? `
      mutation DiscountCodeDelete($id: ID!) {
        discountCodeDelete(id: $id) {
          deletedCodeDiscountId
          userErrors { field message }
        }
      }
    `
    : `
      mutation DiscountAutomaticDelete($id: ID!) {
        discountAutomaticDelete(id: $id) {
          deletedAutomaticDiscountId
          userErrors { field message }
        }
      }
    `;
  try {
    const res = await shopifyGraphql<
      Record<string, { userErrors: Array<{ field: string[]; message: string }> }>
    >(shop, accessToken, mutation, { id });
    const payload = isCode ? res.discountCodeDelete : res.discountAutomaticDelete;
    if (payload.userErrors.length > 0) {
      throw new ValidationError(payload.userErrors.map((e) => e.message).join('; '), 422);
    }
  } catch (err) {
    const missing = detectMissingScope(err, 'write_discounts');
    if (missing) throw missing;
    throw err;
  }
}
