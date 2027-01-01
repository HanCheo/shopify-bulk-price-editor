import { formatMoneyAmount } from './engine.js';
import { shopifyGraphql } from './shopify.js';
import { ValidationError, type AutoDiscount, type CreateAutoDiscountInput } from './types.js';

interface RawDiscountBasic {
  __typename?: string;
  title: string;
  status: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
  startsAt: string;
  endsAt: string | null;
  summary: string;
  combinesWith: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  customerGets: {
    value:
      | { __typename: 'DiscountPercentage'; percentage: number }
      | {
          __typename: 'DiscountAmount';
          amount: { amount: string; currencyCode: string };
          appliesOnEachItem: boolean;
        };
    items:
      | { __typename: 'AllDiscountItems'; allItems: boolean }
      | { __typename: 'DiscountProducts'; products: { nodes: Array<{ id: string }> } }
      | { __typename: string };
  };
}

const DISCOUNT_BASIC_FIELDS = `
  __typename
  ... on DiscountAutomaticBasic {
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
      items {
        __typename
        ... on AllDiscountItems {
          allItems
        }
        ... on DiscountProducts {
          products(first: 250) {
            nodes {
              id
            }
          }
        }
      }
    }
  }
`;

function mapDiscountNode(id: string, d: RawDiscountBasic): AutoDiscount | null {
  if (d.__typename && d.__typename !== 'DiscountAutomaticBasic') return null;
  if (!d.customerGets) return null;

  const val = d.customerGets.value;
  const valueType: AutoDiscount['valueType'] =
    val.__typename === 'DiscountPercentage' ? 'percentage' : 'amount';
  const value =
    val.__typename === 'DiscountPercentage'
      ? Number((val.percentage * 100).toFixed(2))
      : Number(val.amount.amount);

  const items = d.customerGets.items;
  let scope: AutoDiscount['scope'] = 'all';
  let productIds: string[] = [];
  if (items.__typename === 'DiscountProducts' && 'products' in items) {
    scope = 'products';
    productIds = items.products.nodes.map((p) => p.id);
  }

  return {
    id,
    title: d.title,
    status: d.status,
    valueType,
    value,
    scope,
    productIds,
    productCount: productIds.length,
    startsAt: d.startsAt,
    endsAt: d.endsAt ?? null,
    combinesWith: d.combinesWith,
    summary: d.summary,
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

export async function fetchShopifyAutoDiscounts(
  shop: string,
  accessToken: string,
): Promise<AutoDiscount[]> {
  const query = `
    query FetchAutoDiscounts($cursor: String) {
      discountNodes(first: 50, after: $cursor, query: "method:automatic") {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          discount {
            ${DISCOUNT_BASIC_FIELDS}
          }
        }
      }
    }
  `;

  interface AutoDiscountsQuery {
    discountNodes: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ id: string; discount: RawDiscountBasic | null }>;
    };
  }

  const out: AutoDiscount[] = [];
  let cursor: string | null = null;

  do {
    const data: AutoDiscountsQuery = await shopifyGraphql<AutoDiscountsQuery>(
      shop,
      accessToken,
      query,
      { cursor },
    );
    for (const node of data.discountNodes.nodes) {
      if (!node.discount) continue;
      const mapped = mapDiscountNode(node.id, node.discount);
      if (mapped) out.push(mapped);
    }
    cursor = data.discountNodes.pageInfo.hasNextPage ? data.discountNodes.pageInfo.endCursor : null;
  } while (cursor);

  return out;
}

export async function createShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  input: CreateAutoDiscountInput,
  currencyCode = 'USD',
): Promise<AutoDiscount> {
  const uniqueProductIds = Array.from(new Set(input.productIds ?? []));
  if (input.scope === 'products' && uniqueProductIds.length === 0) {
    throw new ValidationError('Select at least one product when discount scope is specific products');
  }
  if (input.scope === 'products' && uniqueProductIds.length > 250) {
    throw new ValidationError(
      `Shopify automatic discounts support up to 250 specific products per discount (${uniqueProductIds.length} selected). Narrow your filter or apply to all products.`,
    );
  }

  const mutation = `
    mutation DiscountAutomaticBasicCreate($automaticBasicDiscount: DiscountAutomaticBasicInput!) {
      discountAutomaticBasicCreate(automaticBasicDiscount: $automaticBasicDiscount) {
        automaticDiscountNode {
          id
          automaticDiscount {
            ${DISCOUNT_BASIC_FIELDS}
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const automaticBasicDiscount = {
    title: input.title.trim(),
    startsAt: new Date(input.startsAt).toISOString(),
    endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
    combinesWith: input.combinesWith,
    customerGets: {
      value:
        input.valueType === 'percentage'
          ? { percentage: Number((input.value / 100).toFixed(4)) }
          : {
              discountAmount: {
                amount: formatMoneyAmount(input.value, currencyCode),
                appliesOnEachItem: true,
              },
            },
      items:
        input.scope === 'all'
          ? { all: true }
          : { products: { productsToAdd: uniqueProductIds } },
    },
  };

  const res = await shopifyGraphql<{
    discountAutomaticBasicCreate: {
      automaticDiscountNode: {
        id: string;
        automaticDiscount: RawDiscountBasic | null;
      } | null;
      userErrors: Array<{ field: string[]; message: string }>;
    };
  }>(shop, accessToken, mutation, { automaticBasicDiscount });

  const payload = res.discountAutomaticBasicCreate;
  if (payload.userErrors.length > 0 || !payload.automaticDiscountNode) {
    throw new Error(
      payload.userErrors.map((e) => e.message).join('; ') || 'Automatic discount creation failed',
    );
  }

  const mapped = payload.automaticDiscountNode.automaticDiscount
    ? mapDiscountNode(payload.automaticDiscountNode.id, payload.automaticDiscountNode.automaticDiscount)
    : null;

  return (
    mapped ?? {
      id: payload.automaticDiscountNode.id,
      title: input.title.trim(),
      status: new Date(input.startsAt).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
      valueType: input.valueType,
      value: input.value,
      scope: input.scope,
      productIds: uniqueProductIds,
      productCount: uniqueProductIds.length,
      startsAt: new Date(input.startsAt).toISOString(),
      endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
      combinesWith: input.combinesWith,
      summary: summarizeAutoDiscount(input, currencyCode),
    }
  );
}

export async function activateShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
): Promise<void> {
  const mutation = `
    mutation DiscountAutomaticActivate($id: ID!) {
      discountAutomaticActivate(id: $id) {
        userErrors { field message }
      }
    }
  `;
  const res = await shopifyGraphql<{
    discountAutomaticActivate: { userErrors: Array<{ field: string[]; message: string }> };
  }>(shop, accessToken, mutation, { id });
  const errs = res.discountAutomaticActivate.userErrors;
  if (errs.length > 0) throw new Error(errs.map((e) => e.message).join('; '));
}

export async function deactivateShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
): Promise<void> {
  const mutation = `
    mutation DiscountAutomaticDeactivate($id: ID!) {
      discountAutomaticDeactivate(id: $id) {
        userErrors { field message }
      }
    }
  `;
  const res = await shopifyGraphql<{
    discountAutomaticDeactivate: { userErrors: Array<{ field: string[]; message: string }> };
  }>(shop, accessToken, mutation, { id });
  const errs = res.discountAutomaticDeactivate.userErrors;
  if (errs.length > 0) throw new Error(errs.map((e) => e.message).join('; '));
}

export async function deleteShopifyAutoDiscount(
  shop: string,
  accessToken: string,
  id: string,
): Promise<void> {
  const mutation = `
    mutation DiscountAutomaticDelete($id: ID!) {
      discountAutomaticDelete(id: $id) {
        deletedAutomaticDiscountId
        userErrors { field message }
      }
    }
  `;
  const res = await shopifyGraphql<{
    discountAutomaticDelete: { userErrors: Array<{ field: string[]; message: string }> };
  }>(shop, accessToken, mutation, { id });
  const errs = res.discountAutomaticDelete.userErrors;
  if (errs.length > 0) throw new Error(errs.map((e) => e.message).join('; '));
}
