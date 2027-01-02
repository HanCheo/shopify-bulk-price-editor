import {
  applyCharmRounding,
  formatMoneyAmount,
  isZeroDecimalCurrency,
  normalizeCompareAt,
  roundMoney,
} from './engine.js';
import { ShopifyGraphqlError, runConcurrent, shopifyGraphql } from './shopify.js';
import {
  ValidationError,
  type MarketCatalogInfo,
  type MarketFixedPrice,
  type MarketPriceRule,
  type ProductVariant,
  type SnapshotItem,
} from './types.js';

function isAccessDeniedError(err: unknown): boolean {
  if (err instanceof ShopifyGraphqlError && err.codes.includes('ACCESS_DENIED')) {
    return true;
  }
  return err instanceof Error && /access denied/i.test(err.message);
}

interface RawPriceNode {
  originType: 'FIXED' | 'RELATIVE';
  variant: { id: string } | null;
  price: { amount: string; currencyCode: string };
  compareAtPrice: { amount: string; currencyCode: string } | null;
}

interface RawPriceList {
  id: string;
  name: string;
  currency: string;
  parent: {
    adjustment: {
      type: string;
      value: number;
    } | null;
  } | null;
  prices: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: RawPriceNode[];
  };
}

const PRICE_LIST_FIELDS = `
  id
  name
  currency
  parent {
    adjustment {
      type
      value
    }
  }
  prices(first: 250) {
    pageInfo { hasNextPage endCursor }
    nodes {
      originType
      variant { id }
      price { amount currencyCode }
      compareAtPrice { amount currencyCode }
    }
  }
`;

function collectFixedPrices(
  nodes: RawPriceNode[],
  target: Record<string, MarketFixedPrice>,
): void {
  for (const node of nodes) {
    const variantId = node.variant?.id;
    if (!variantId) continue;
    target[variantId] = {
      variantId,
      price: Number(node.price.amount),
      compareAtPrice: node.compareAtPrice ? Number(node.compareAtPrice.amount) : null,
      originType: node.originType === 'FIXED' ? 'FIXED' : 'RELATIVE',
    };
  }
}

async function hydratePriceList(
  shop: string,
  accessToken: string,
  raw: RawPriceList,
  catalogId: string,
  title: string,
): Promise<MarketCatalogInfo> {
  const fixedPrices: Record<string, MarketFixedPrice> = {};
  collectFixedPrices(raw.prices.nodes, fixedPrices);

  let hasNext = raw.prices.pageInfo.hasNextPage;
  let cursor = raw.prices.pageInfo.endCursor;

  const pageQuery = `
    query FetchPriceListPrices($id: ID!, $cursor: String) {
      priceList(id: $id) {
        prices(first: 250, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            originType
            variant { id }
            price { amount currencyCode }
            compareAtPrice { amount currencyCode }
          }
        }
      }
    }
  `;

  while (hasNext && cursor) {
    const pageData = await shopifyGraphql<{
      priceList: {
        prices: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: RawPriceNode[];
        };
      } | null;
    }>(shop, accessToken, pageQuery, { id: raw.id, cursor });
    const pagePrices = pageData.priceList?.prices;
    if (!pagePrices) break;
    collectFixedPrices(pagePrices.nodes, fixedPrices);
    hasNext = pagePrices.pageInfo.hasNextPage;
    cursor = pagePrices.pageInfo.endCursor;
  }

  return {
    id: catalogId,
    title,
    priceListId: raw.id,
    currencyCode: raw.currency,
    adjustmentType: raw.parent?.adjustment?.type,
    adjustmentValue: raw.parent?.adjustment?.value,
    fixedPrices,
  };
}

export async function fetchShopifyMarkets(
  shop: string,
  accessToken: string,
): Promise<MarketCatalogInfo[]> {
  const MAX_PAGES = 20;
  const catalogsQuery = `
    query FetchMarketCatalogs($cursor: String) {
      catalogs(first: 25, after: $cursor, type: MARKET) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          id
          title
          priceList {
            ${PRICE_LIST_FIELDS}
          }
        }
      }
    }
  `;

  try {
    const catalogNodes: Array<{ id: string; title: string; priceList: RawPriceList }> = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const data: {
        catalogs: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<{ id: string; title: string; priceList: RawPriceList | null }>;
        };
      } = await shopifyGraphql(shop, accessToken, catalogsQuery, { cursor });
      for (const c of data.catalogs.nodes) {
        if (c.priceList) {
          catalogNodes.push({ id: c.id, title: c.title, priceList: c.priceList });
        }
      }
      cursor = data.catalogs.pageInfo.hasNextPage ? data.catalogs.pageInfo.endCursor : null;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);

    const out = new Array<MarketCatalogInfo>(catalogNodes.length);
    await runConcurrent(
      catalogNodes.map((c, idx) => ({ c, idx })),
      3,
      async ({ c, idx }) => {
        out[idx] = await hydratePriceList(shop, accessToken, c.priceList, c.id, c.title);
      },
    );
    if (out.length > 0) return out;
  } catch (err) {
    if (!isAccessDeniedError(err)) throw err;
    // Missing market scope falls back to priceLists query
  }

  const priceListsQuery = `
    query FetchPriceLists($cursor: String) {
      priceLists(first: 25, after: $cursor) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ${PRICE_LIST_FIELDS}
        }
      }
    }
  `;

  try {
    const priceLists: RawPriceList[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const data: {
        priceLists: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: RawPriceList[];
        };
      } = await shopifyGraphql(shop, accessToken, priceListsQuery, { cursor });
      priceLists.push(...data.priceLists.nodes);
      cursor = data.priceLists.pageInfo.hasNextPage ? data.priceLists.pageInfo.endCursor : null;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);

    const out = new Array<MarketCatalogInfo>(priceLists.length);
    await runConcurrent(
      priceLists.map((pl, idx) => ({ pl, idx })),
      3,
      async ({ pl, idx }) => {
        out[idx] = await hydratePriceList(shop, accessToken, pl, pl.id, pl.name);
      },
    );
    return out;
  } catch (err) {
    if (!isAccessDeniedError(err)) throw err;
    return [];
  }
}

function isNotFoundUserError(message: string): boolean {
  return /not[_\s-]?found|does not exist|couldn't be found|could not be found/i.test(message);
}

export async function pushShopifyMarketFixedPrices(
  shop: string,
  accessToken: string,
  priceListId: string,
  currencyCode: string,
  updates: Array<{ variantId: string; price: number; compareAtPrice: number | null }>,
  onBatchApplied?: (variantIds: string[]) => void,
  options?: { ignoreNotFound?: boolean },
): Promise<void> {
  const mutation = `
    mutation PriceListFixedPricesAdd($priceListId: ID!, $prices: [PriceListPriceInput!]!) {
      priceListFixedPricesAdd(priceListId: $priceListId, prices: $prices) {
        prices {
          variant { id }
          originType
        }
        userErrors { field message }
      }
    }
  `;

  const toInput = (u: { variantId: string; price: number; compareAtPrice: number | null }) => ({
    variantId: u.variantId,
    price: { amount: formatMoneyAmount(u.price, currencyCode), currencyCode },
    compareAtPrice:
      u.compareAtPrice === null
        ? null
        : { amount: formatMoneyAmount(u.compareAtPrice, currencyCode), currencyCode },
  });

  const batches: Array<typeof updates> = [];
  for (let i = 0; i < updates.length; i += 100) {
    batches.push(updates.slice(i, i + 100));
  }
  await runConcurrent(batches, 4, async (chunk) => {
    const prices = chunk.map(toInput);
    const res = await shopifyGraphql<{
      priceListFixedPricesAdd: {
        userErrors: Array<{ field: string[]; message: string }>;
      };
    }>(shop, accessToken, mutation, { priceListId, prices });
    const errs = res.priceListFixedPricesAdd.userErrors;
    if (errs.length > 0) {
      if (options?.ignoreNotFound && errs.every((e) => isNotFoundUserError(e.message))) {
        if (chunk.length === 1) {
          onBatchApplied?.([chunk[0].variantId]);
          return;
        }
        for (const item of chunk) {
          const singleRes = await shopifyGraphql<{
            priceListFixedPricesAdd: {
              userErrors: Array<{ field: string[]; message: string }>;
            };
          }>(shop, accessToken, mutation, { priceListId, prices: [toInput(item)] });
          const singleErrs = singleRes.priceListFixedPricesAdd.userErrors;
          if (singleErrs.length > 0 && !singleErrs.every((e) => isNotFoundUserError(e.message))) {
            throw new ValidationError(singleErrs.map((e) => e.message).join('; '), 422);
          }
          onBatchApplied?.([item.variantId]);
        }
        return;
      }
      throw new ValidationError(errs.map((e) => e.message).join('; '), 422);
    }
    onBatchApplied?.(prices.map((p) => p.variantId));
  });
}

export async function deleteShopifyMarketFixedPrices(
  shop: string,
  accessToken: string,
  priceListId: string,
  variantIds: string[],
  onBatchApplied?: (variantIds: string[]) => void,
  options?: { ignoreNotFound?: boolean },
): Promise<void> {
  const mutation = `
    mutation PriceListFixedPricesDelete($priceListId: ID!, $variantIds: [ID!]!) {
      priceListFixedPricesDelete(priceListId: $priceListId, variantIds: $variantIds) {
        deletedFixedPriceVariantIds
        userErrors { field message }
      }
    }
  `;

  const batches: string[][] = [];
  for (let i = 0; i < variantIds.length; i += 100) {
    batches.push(variantIds.slice(i, i + 100));
  }
  await runConcurrent(batches, 4, async (batch) => {
    const res = await shopifyGraphql<{
      priceListFixedPricesDelete: {
        userErrors: Array<{ field: string[]; message: string }>;
      };
    }>(shop, accessToken, mutation, { priceListId, variantIds: batch });
    const errs = res.priceListFixedPricesDelete.userErrors;
    if (errs.length > 0) {
      if (options?.ignoreNotFound && errs.every((e) => isNotFoundUserError(e.message))) {
        if (batch.length === 1) {
          onBatchApplied?.(batch);
          return;
        }
        for (const variantId of batch) {
          const singleRes = await shopifyGraphql<{
            priceListFixedPricesDelete: {
              userErrors: Array<{ field: string[]; message: string }>;
            };
          }>(shop, accessToken, mutation, { priceListId, variantIds: [variantId] });
          const singleErrs = singleRes.priceListFixedPricesDelete.userErrors;
          if (singleErrs.length > 0 && !singleErrs.every((e) => isNotFoundUserError(e.message))) {
            throw new ValidationError(singleErrs.map((e) => e.message).join('; '), 422);
          }
          onBatchApplied?.([variantId]);
        }
        return;
      }
      throw new ValidationError(errs.map((e) => e.message).join('; '), 422);
    }
    onBatchApplied?.(batch);
  });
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

  let rawPrice = prevPrice;
  switch (rule.op) {
    case 'keep':
      rawPrice = prevPrice;
      break;
    case 'decrease_pct':
      rawPrice = prevPrice * (1 - rule.value / 100);
      break;
    case 'increase_pct':
      rawPrice = prevPrice * (1 + rule.value / 100);
      break;
    case 'decrease_amt':
      rawPrice = prevPrice - rule.value;
      break;
    case 'increase_amt':
      rawPrice = prevPrice + rule.value;
      break;
    case 'fixed':
      rawPrice = rule.value;
      break;
  }

  const newPrice = applyCharmRounding(rawPrice, rule.rounding, marketCurrency);
  let newCompareAt = prevCompareAt;
  if (rule.compareAtMode === 'move_current') {
    newCompareAt = !missingCrossFx && prevPrice > newPrice ? prevPrice : prevCompareAt;
  } else if (rule.compareAtMode === 'clear') {
    newCompareAt = null;
  } else if (rule.compareAtMode === 'add_pct') {
    newCompareAt = applyCharmRounding(
      newPrice * (1 + (rule.compareAtPct ?? 25) / 100),
      rule.rounding,
      marketCurrency,
    );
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

export function summarizeMarketPriceRule(
  rule: MarketPriceRule,
  marketTitle: string,
  currencyCode: string,
): string {
  if (rule.mode === 'reset') {
    return `${marketTitle} (${currencyCode}) · Reset fixed prices to auto rate`;
  }
  const formattedVal = formatMoneyAmount(rule.value, currencyCode);
  const opMap: Record<MarketPriceRule['op'], string> = {
    keep: 'Keep price',
    decrease_pct: `-${rule.value}%`,
    increase_pct: `+${rule.value}%`,
    decrease_amt: `-${formattedVal} ${currencyCode}`,
    increase_amt: `+${formattedVal} ${currencyCode}`,
    fixed: `Set ${formattedVal} ${currencyCode}`,
  };
  const parts = [`${marketTitle} (${currencyCode})`, opMap[rule.op]];
  if (rule.rounding !== 'none') {
    parts.push(
      isZeroDecimalCurrency(currencyCode)
        ? rule.rounding === '99'
          ? 'charm 900/90'
          : rule.rounding === '95'
            ? 'charm 500/50'
            : 'round 100'
        : `.${rule.rounding}`,
    );
  }
  return parts.join(' · ');
}
