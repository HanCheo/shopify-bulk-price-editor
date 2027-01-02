import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { formatMoneyAmount } from './engine.js';
import type { Store } from './store.js';
import type {
  ActiveSubscriptionInfo,
  BillingInterval,
  BillingTier,
  PlanKey,
  PlanLimits,
  ProductVariant,
  ShopifyLocation,
} from './types.js';
import { MissingScopeError } from './types.js';

const API_VERSION = '2026-01';
const TOKEN_REFRESH_BUFFER_MS = 60_000;

export const PLAN_LIMITS: Record<PlanKey, PlanLimits> = {
  free: {
    name: 'Inkbevel Bulk Editor Free',
    monthlyPrice: 0,
    annualPrice: 0,
    trialDays: 0,
    maxVariantsPerJob: 50,
    monthlyVariantLimit: 3,
    maxMonthlyReverts: 1,
    maxActiveSchedules: 0,
    maxAutoDiscounts: 0,
    allowWeeklySchedule: false,
    allowNewProductSync: false,
    allowCostEditor: false,
    allowMarketPrices: false,
    maxSnapshotJobs: 1,
    snapshotRetentionDays: 7,
    maxSnapshotRows: 50,
  },
  growth: {
    name: 'Inkbevel Bulk Editor Growth',
    monthlyPrice: 9.99,
    annualPrice: 84,
    trialDays: 0,
    maxVariantsPerJob: 2000,
    monthlyVariantLimit: null,
    maxMonthlyReverts: null,
    maxActiveSchedules: 10,
    maxAutoDiscounts: 10,
    allowWeeklySchedule: false,
    allowNewProductSync: false,
    allowCostEditor: false,
    allowMarketPrices: false,
    maxSnapshotJobs: 10,
    snapshotRetentionDays: 30,
    maxSnapshotRows: 20000,
  },
  pro: {
    name: 'Inkbevel Bulk Editor Pro',
    monthlyPrice: 19.99,
    annualPrice: 168,
    trialDays: 0,
    maxVariantsPerJob: 5000,
    monthlyVariantLimit: null,
    maxMonthlyReverts: null,
    maxActiveSchedules: 20,
    maxAutoDiscounts: 20,
    allowWeeklySchedule: true,
    allowNewProductSync: true,
    allowCostEditor: false,
    allowMarketPrices: false,
    maxSnapshotJobs: 15,
    snapshotRetentionDays: 60,
    maxSnapshotRows: 75000,
  },
  scale: {
    name: 'Inkbevel Bulk Editor Scale',
    monthlyPrice: 39.99,
    annualPrice: 336,
    trialDays: 0,
    maxVariantsPerJob: 15000,
    monthlyVariantLimit: null,
    maxMonthlyReverts: null,
    maxActiveSchedules: 50,
    maxAutoDiscounts: null,
    allowWeeklySchedule: true,
    allowNewProductSync: true,
    allowCostEditor: true,
    allowMarketPrices: true,
    maxSnapshotJobs: 25,
    snapshotRetentionDays: 90,
    maxSnapshotRows: 375000,
  },
};

export const BILLING_PLANS: Record<BillingTier, PlanLimits & { price: number }> = {
  growth: { ...PLAN_LIMITS.growth, price: PLAN_LIMITS.growth.monthlyPrice },
  pro: { ...PLAN_LIMITS.pro, price: PLAN_LIMITS.pro.monthlyPrice },
  scale: { ...PLAN_LIMITS.scale, price: PLAN_LIMITS.scale.monthlyPrice },
};

export function normalizePlan(plan?: string | null): PlanKey {
  if (plan === 'scale') return 'scale';
  if (plan === 'pro') return 'pro';
  if (plan === 'growth') return 'growth';
  return 'free';
}

export function isValidShopDomain(shop: string): boolean {
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop);
}

export function verifyQueryHmac(
  query: Record<string, string | string[] | undefined>,
  secret: string,
): boolean {
  const hmac = typeof query.hmac === 'string' ? query.hmac : '';
  if (!hmac || !secret) return false;

  const message = Object.keys(query)
    .filter((k) => k !== 'hmac' && k !== 'signature')
    .sort()
    .map((k) => {
      const val = query[k];
      const str = Array.isArray(val) ? val.join(',') : (val ?? '');
      return `${k}=${str}`;
    })
    .join('&');

  const digest = crypto.createHmac('sha256', secret).update(message).digest('hex');
  const a = Buffer.from(digest, 'utf8');
  const b = Buffer.from(hmac, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyWebhookHmac(
  rawBody: Buffer,
  hmacHeader: string | undefined,
  secret: string,
): boolean {
  if (!hmacHeader || !secret) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(digest, 'utf8');
  const b = Buffer.from(hmacHeader, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface SessionTokenPayload {
  shop: string;
  sub: string;
  dest: string;
  exp: number;
}

const CLOCK_SKEW_SECONDS = 5;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export function verifySessionToken(
  token: string,
  apiKey: string,
  apiSecret: string,
): SessionTokenPayload | null {
  if (!token || !apiKey || !apiSecret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!BASE64URL_RE.test(headerB64) || !BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) {
    return null;
  }

  let header: { alg?: unknown };
  let payload: { aud?: unknown; exp?: unknown; nbf?: unknown; dest?: unknown; iss?: unknown; sub?: unknown };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: unknown };
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: unknown;
      exp?: unknown;
      nbf?: unknown;
      dest?: unknown;
      iss?: unknown;
      sub?: unknown;
    };
  } catch {
    return null;
  }

  if (header.alg !== 'HS256') return null;

  const expectedSig = crypto
    .createHmac('sha256', apiSecret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const providedSig = Buffer.from(sigB64, 'base64url');
  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
    return null;
  }

  if (payload.aud !== apiKey) return null;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec > payload.exp + CLOCK_SKEW_SECONDS) return null;
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) return null;
    if (nowSec + CLOCK_SKEW_SECONDS < payload.nbf) return null;
  }

  const dest = typeof payload.dest === 'string' ? payload.dest : '';
  const destMatch = /^https:\/\/([a-z0-9][a-z0-9-]*\.myshopify\.com)$/i.exec(dest);
  if (!destMatch || !isValidShopDomain(destMatch[1])) return null;
  const shop = destMatch[1].toLowerCase();
  if (typeof payload.iss !== 'string' || !payload.iss.startsWith(`${dest}/admin`)) return null;

  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  return { shop, sub, dest, exp: payload.exp };
}

export interface OfflineTokenResult {
  accessToken: string;
  scope: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
}

class TokenHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface RawTokenResponse {
  access_token: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

function parseOfflineTokenResponse(data: RawTokenResponse): OfflineTokenResult {
  const now = Date.now();
  return {
    accessToken: data.access_token,
    scope: data.scope ?? '',
    refreshToken: data.refresh_token ?? null,
    tokenExpiresAt:
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? new Date(now + data.expires_in * 1000).toISOString()
        : null,
    refreshTokenExpiresAt:
      typeof data.refresh_token_expires_in === 'number' && data.refresh_token_expires_in > 0
        ? new Date(now + data.refresh_token_expires_in * 1000).toISOString()
        : null,
  };
}

async function postTokenForm(shop: string, params: URLSearchParams, label: string): Promise<OfflineTokenResult> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  if (!res.ok) {
    throw new TokenHttpError(`Shopify ${label} failed (${res.status})`, res.status);
  }
  const data = (await res.json()) as RawTokenResponse;
  return parseOfflineTokenResponse(data);
}

export async function exchangeSessionTokenForOfflineAccessToken(
  shop: string,
  sessionToken: string,
): Promise<OfflineTokenResult> {
  const clientId = process.env.SHOPIFY_API_KEY ?? '';
  const clientSecret = process.env.SHOPIFY_API_SECRET ?? '';
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: sessionToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
    requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
    expiring: '1',
  });
  return postTokenForm(shop, params, 'token exchange');
}

export async function exchangeAccessToken(shop: string, code: string): Promise<OfflineTokenResult> {
  const clientId = process.env.SHOPIFY_API_KEY ?? '';
  const clientSecret = process.env.SHOPIFY_API_SECRET ?? '';
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    expiring: '1',
  });
  return postTokenForm(shop, params, 'token exchange');
}

export async function refreshOfflineAccessToken(
  shop: string,
  refreshToken: string,
): Promise<OfflineTokenResult> {
  const clientId = process.env.SHOPIFY_API_KEY ?? '';
  const clientSecret = process.env.SHOPIFY_API_SECRET ?? '';
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  return postTokenForm(shop, params, 'token refresh');
}

// Per-shop mutex avoids racing concurrent refresh_token rotations in-process
const tokenRefreshLocks = new Map<string, Promise<string>>();

function isExpiringSoon(tokenExpiresAt?: string | null): boolean {
  if (!tokenExpiresAt) return false;
  const expiresMs = new Date(tokenExpiresAt).getTime();
  return Number.isFinite(expiresMs) && expiresMs - Date.now() <= TOKEN_REFRESH_BUFFER_MS;
}

export async function getValidAccessToken(
  store: Store,
  shop: string,
  sessionToken?: string,
): Promise<string> {
  const session = await store.getShop(shop);
  if (!session) {
    throw new Error(`Shop session not found for ${shop}`);
  }
  if (!session.refreshToken || !isExpiringSoon(session.tokenExpiresAt)) {
    return session.accessToken;
  }

  const inflight = tokenRefreshLocks.get(shop);
  if (inflight) return inflight;

  const refreshPromise = (async () => {
    const latest = await store.getShop(shop, { bypassCache: true });
    if (!latest) throw new Error(`Shop session not found for ${shop}`);
    if (!latest.refreshToken || !isExpiringSoon(latest.tokenExpiresAt)) {
      return latest.accessToken;
    }

    let rotated: OfflineTokenResult;
    try {
      rotated = await refreshOfflineAccessToken(shop, latest.refreshToken);
    } catch (err) {
      if (err instanceof TokenHttpError && err.status === 401) {
        const reloaded = await store.getShop(shop, { bypassCache: true });
        if (
          reloaded &&
          reloaded.accessToken !== latest.accessToken &&
          !isExpiringSoon(reloaded.tokenExpiresAt)
        ) {
          return reloaded.accessToken;
        }
        let retryRotated: OfflineTokenResult | null = null;
        if (reloaded?.refreshToken && reloaded.refreshToken !== latest.refreshToken) {
          try {
            retryRotated = await refreshOfflineAccessToken(shop, reloaded.refreshToken);
          } catch (retryErr) {
            if (!(retryErr instanceof TokenHttpError && retryErr.status === 401)) {
              throw retryErr;
            }
          }
        }
        if (retryRotated) {
          rotated = retryRotated;
        } else {
          if (!sessionToken) {
            throw new Error(
              `Shopify offline refresh token rejected (401) for ${shop}; re-open Inkbevel Bulk Editor in Shopify Admin to re-authenticate`,
            );
          }
          rotated = await exchangeSessionTokenForOfflineAccessToken(shop, sessionToken);
        }
      } else {
        throw err;
      }
    }

    await store.updateShopTokens(shop, {
      accessToken: rotated.accessToken,
      scope: rotated.scope || latest.scope,
      refreshToken: rotated.refreshToken,
      tokenExpiresAt: rotated.tokenExpiresAt,
      refreshTokenExpiresAt: rotated.refreshTokenExpiresAt,
    });
    return rotated.accessToken;
  })().finally(() => {
    tokenRefreshLocks.delete(shop);
  });

  tokenRefreshLocks.set(shop, refreshPromise);
  return refreshPromise;
}

export class ShopifyGraphqlError extends Error {
  readonly codes: string[];

  constructor(message: string, codes: string[]) {
    super(message);
    this.name = 'ShopifyGraphqlError';
    this.codes = codes;
  }
}

interface GraphqlResponse<T> {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
  extensions?: {
    cost?: {
      requestedQueryCost?: number;
      throttleStatus?: { currentlyAvailable: number; restoreRate: number };
    };
  };
}

export async function shopifyGraphql<T>(
  shop: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
  attempt = 0,
): Promise<T> {
  const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (res.status === 429 && attempt < 6) {
    const retryAfter = Number(res.headers.get('Retry-After') ?? '2');
    const waitMs = Math.max(500, Math.min(10_000, (Number.isFinite(retryAfter) ? retryAfter : 2) * 1000));
    await delay(waitMs);
    return shopifyGraphql<T>(shop, accessToken, query, variables, attempt + 1);
  }

  if (!res.ok) {
    throw new Error(`Shopify GraphQL HTTP ${res.status}`);
  }

  const json = (await res.json()) as GraphqlResponse<T>;
  const cost = json.extensions?.cost;
  const throttle = cost?.throttleStatus;
  const restoreRate = throttle?.restoreRate && throttle.restoreRate > 0 ? throttle.restoreRate : 100;
  const available = throttle?.currentlyAvailable;

  if (json.errors?.length) {
    const throttled = json.errors.some(
      (e) =>
        e.extensions?.code === 'THROTTLED' ||
        e.message.toLowerCase().includes('throttled'),
    );
    if (throttled && attempt < 6) {
      const requested = cost?.requestedQueryCost ?? 200;
      const deficit = Math.max(requested - (available ?? 0), 100);
      const waitMs = Math.min(10_000, Math.ceil((deficit / restoreRate) * 1000) + 300 * (attempt + 1));
      await delay(waitMs);
      return shopifyGraphql<T>(shop, accessToken, query, variables, attempt + 1);
    }
    const codes = json.errors
      .map((e) => e.extensions?.code)
      .filter((c): c is string => typeof c === 'string' && c.length > 0);
    throw new ShopifyGraphqlError(json.errors.map((e) => e.message).join('; '), codes);
  }

  if (available !== undefined && available < restoreRate * 1.5) {
    const waitMs = Math.min(2000, Math.ceil(((restoreRate * 1.5 - available) / restoreRate) * 1000));
    await delay(waitMs);
  }

  if (!json.data) throw new Error('Empty GraphQL response');
  return json.data;
}

export async function fetchShopCurrencyCode(
  shop: string,
  accessToken: string,
): Promise<string> {
  const query = `
    query ShopCurrencyCode {
      shop {
        currencyCode
      }
    }
  `;
  const data = await shopifyGraphql<{
    shop: { currencyCode?: string } | null;
  }>(shop, accessToken, query);
  return data.shop?.currencyCode || 'USD';
}

export async function fetchShopifyProducts(
  shop: string,
  accessToken: string,
): Promise<{ variants: ProductVariant[]; currencyCode: string }> {
  const productsField = `
      products(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          handle
          title
          vendor
          productType
          status
          tags
          featuredMedia {
            preview {
              image {
                url(transform: { maxWidth: 96, maxHeight: 96 })
              }
            }
          }
          collections(first: 25) {
            pageInfo { hasNextPage endCursor }
            nodes { title }
          }
          variants(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              title
              sku
              price
              compareAtPrice
              inventoryQuantity
              image {
                url(transform: { maxWidth: 96, maxHeight: 96 })
              }
              inventoryItem {
                id
                unitCost { amount }
              }
            }
          }
        }
      }
  `;
  const firstPageQuery = `
    query FetchProducts($cursor: String) {
      shop { currencyCode }
      ${productsField}
    }
  `;
  const nextPageQuery = `
    query FetchProductsPage($cursor: String) {
      ${productsField}
    }
  `;

  const collectionsQuery = `
    query FetchProductCollections($productId: ID!, $cursor: String) {
      product(id: $productId) {
        collections(first: 25, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes { title }
        }
      }
    }
  `;

  const variantsQuery = `
    query FetchProductVariants($productId: ID!, $cursor: String) {
      product(id: $productId) {
        variants(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            title
            sku
            price
            compareAtPrice
            inventoryQuantity
            image {
              url(transform: { maxWidth: 96, maxHeight: 96 })
            }
            inventoryItem {
              id
              unitCost { amount }
            }
          }
        }
      }
    }
  `;

  interface VariantNode {
    id: string;
    title: string;
    sku: string | null;
    price: string;
    compareAtPrice: string | null;
    inventoryQuantity: number | null;
    image: { url: string } | null;
    inventoryItem: { id: string; unitCost: { amount: string } | null } | null;
  }

  interface ProductNode {
    id: string;
    handle: string;
    title: string;
    vendor: string;
    productType: string;
    status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
    tags: string[];
    featuredMedia: { preview: { image: { url: string } | null } | null } | null;
    collections: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{ title: string }>;
    };
    variants: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: VariantNode[];
    };
  }

  interface ProductCollectionsQuery {
    product: {
      collections: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{ title: string }>;
      };
    } | null;
  }

  interface ProductsQuery {
    shop?: { currencyCode?: string };
    products: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: ProductNode[];
    };
  }

  interface ProductVariantsQuery {
    product: {
      variants: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: VariantNode[];
      };
    } | null;
  }

  const out: ProductVariant[] = [];
  const pushVariant = (p: ProductNode, cols: string[], v: VariantNode) => {
    out.push({
      id: v.id,
      productId: p.id,
      handle: p.handle,
      productTitle: p.title,
      variantTitle: v.title,
      sku: v.sku ?? '',
      vendor: p.vendor,
      productType: p.productType,
      collections: cols,
      tags: p.tags,
      price: Number(v.price),
      compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
      unitCost: v.inventoryItem?.unitCost ? Number(v.inventoryItem.unitCost.amount) : null,
      inventoryItemId: v.inventoryItem?.id,
      status: p.status,
      inventoryQuantity: v.inventoryQuantity ?? 0,
      imageUrl: v.image?.url ?? p.featuredMedia?.preview?.image?.url ?? null,
    });
  };

  let cursor: string | null = null;
  let currencyCode = 'USD';

  do {
    const data: ProductsQuery = await shopifyGraphql<ProductsQuery>(
      shop,
      accessToken,
      cursor === null ? firstPageQuery : nextPageQuery,
      { cursor },
    );
    if (data.shop?.currencyCode) {
      currencyCode = data.shop.currencyCode;
    }
    for (const p of data.products.nodes) {
      const cols = p.collections.nodes.map((c) => c.title);
      let colCursor: string | null = p.collections.pageInfo.hasNextPage
        ? p.collections.pageInfo.endCursor
        : null;
      let colPages = 0;
      while (colCursor && colPages < 10) {
        const moreCols = await shopifyGraphql<ProductCollectionsQuery>(
          shop,
          accessToken,
          collectionsQuery,
          { productId: p.id, cursor: colCursor },
        );
        const colPage = moreCols.product?.collections;
        if (!colPage) break;
        for (const c of colPage.nodes) {
          cols.push(c.title);
        }
        colCursor = colPage.pageInfo.hasNextPage ? colPage.pageInfo.endCursor : null;
        colPages += 1;
      }
      for (const v of p.variants.nodes) {
        pushVariant(p, cols, v);
      }
      let variantCursor: string | null = p.variants.pageInfo.hasNextPage
        ? p.variants.pageInfo.endCursor
        : null;
      while (variantCursor) {
        const more = await shopifyGraphql<ProductVariantsQuery>(shop, accessToken, variantsQuery, {
          productId: p.id,
          cursor: variantCursor,
        });
        const page = more.product?.variants;
        if (!page) break;
        for (const v of page.nodes) {
          pushVariant(p, cols, v);
        }
        variantCursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
      }
    }
    cursor = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
  } while (cursor);

  return { variants: out, currencyCode };
}

export async function pushShopifyVariantPrices(
  shop: string,
  accessToken: string,
  updates: Array<{ productId: string; variantId: string; price: number; compareAtPrice: number | null }>,
  onBatchApplied?: (variantIds: string[]) => void,
  currencyCode?: string,
): Promise<void> {
  const byProduct = new Map<string, typeof updates>();
  for (const u of updates) {
    const arr = byProduct.get(u.productId) ?? [];
    arr.push(u);
    byProduct.set(u.productId, arr);
  }

  const mutation = `
    mutation BulkUpdateVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        userErrors { field message }
      }
    }
  `;

  const batches: Array<{
    productId: string;
    batch: Array<{ id: string; price: string; compareAtPrice: string | null }>;
  }> = [];
  for (const [productId, items] of byProduct.entries()) {
    for (let i = 0; i < items.length; i += 100) {
      batches.push({
        productId,
        batch: items.slice(i, i + 100).map((item) => ({
          id: item.variantId,
          price: formatMoneyAmount(item.price, currencyCode),
          compareAtPrice:
            item.compareAtPrice === null ? null : formatMoneyAmount(item.compareAtPrice, currencyCode),
        })),
      });
    }
  }
  await runConcurrent(batches, MUTATION_CONCURRENCY, async ({ productId, batch }) => {
    const res = await shopifyGraphql<{
      productVariantsBulkUpdate: { userErrors: Array<{ field: string[]; message: string }> };
    }>(shop, accessToken, mutation, { productId, variants: batch });
    const errs = res.productVariantsBulkUpdate.userErrors;
    if (errs.length > 0) {
      throw new Error(errs.map((e) => e.message).join('; '));
    }
    onBatchApplied?.(batch.map((b) => b.id));
  });
}

const MUTATION_CONCURRENCY = 4;

export async function runConcurrent<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  let firstError: unknown = null;

  async function worker(): Promise<void> {
    while (!firstError) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      try {
        await fn(items[idx]);
      } catch (err) {
        if (!firstError) firstError = err;
        return;
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (firstError) throw firstError;
}

export async function pushShopifyInventoryCosts(
  shop: string,
  accessToken: string,
  updates: Array<{ inventoryItemId: string; cost: number | null }>,
  onItemApplied?: (inventoryItemId: string) => void,
  currencyCode?: string,
): Promise<void> {
  const mutation = `
    mutation InventoryItemUpdate($id: ID!, $input: InventoryItemInput!) {
      inventoryItemUpdate(id: $id, input: $input) {
        inventoryItem { id }
        userErrors { field message }
      }
    }
  `;

  const validItems = updates.filter((item) => Boolean(item.inventoryItemId));
  await runConcurrent(validItems, MUTATION_CONCURRENCY, async (item) => {
    const res = await shopifyGraphql<{
      inventoryItemUpdate: { userErrors: Array<{ field: string[]; message: string }> };
    }>(shop, accessToken, mutation, {
      id: item.inventoryItemId,
      input: {
        cost: item.cost === null ? null : formatMoneyAmount(item.cost, currencyCode),
      },
    });
    const errs = res.inventoryItemUpdate.userErrors;
    if (errs.length > 0) {
      const msg = errs.map((e) => e.message).join('; ');
      throw new Error(item.cost === null ? `Failed to clear unit cost: ${msg}` : msg);
    }
    onItemApplied?.(item.inventoryItemId);
  });
}

export async function pushShopifyProductTags(
  shop: string,
  accessToken: string,
  productChanges: Array<{ productId: string; add: string[]; remove: string[] }>,
  onProductMutated?: (mutation: { productId: string; added: string[]; removed: string[] }) => void,
): Promise<void> {
  const addMutation = `
    mutation TagsAdd($id: ID!, $tags: [String!]!) {
      tagsAdd(id: $id, tags: $tags) { userErrors { message } }
    }
  `;
  const removeMutation = `
    mutation TagsRemove($id: ID!, $tags: [String!]!) {
      tagsRemove(id: $id, tags: $tags) { userErrors { message } }
    }
  `;

  const activeChanges = productChanges.filter((c) => c.add.length > 0 || c.remove.length > 0);
  await runConcurrent(activeChanges, MUTATION_CONCURRENCY, async (change) => {
    // Shopify tags are case-insensitive; remove before add so casing changes never drop a tag.
    if (change.remove.length > 0) {
      const res = await shopifyGraphql<{
        tagsRemove: { userErrors: Array<{ message: string }> };
      }>(shop, accessToken, removeMutation, { id: change.productId, tags: change.remove });
      const errs = res.tagsRemove.userErrors;
      if (errs.length > 0) {
        throw new Error(errs.map((e) => e.message).join('; '));
      }
      onProductMutated?.({ productId: change.productId, added: [], removed: change.remove });
    }
    if (change.add.length > 0) {
      const res = await shopifyGraphql<{
        tagsAdd: { userErrors: Array<{ message: string }> };
      }>(shop, accessToken, addMutation, { id: change.productId, tags: change.add });
      const errs = res.tagsAdd.userErrors;
      if (errs.length > 0) {
        throw new Error(errs.map((e) => e.message).join('; '));
      }
      onProductMutated?.({ productId: change.productId, added: change.add, removed: [] });
    }
  });
}

export function detectMissingScope(err: unknown, fallbackScope: string): MissingScopeError | null {
  if (err instanceof MissingScopeError) return err;
  const isAccessDeniedCode =
    err instanceof ShopifyGraphqlError && err.codes.includes('ACCESS_DENIED');
  const message = err instanceof Error ? err.message : String(err);
  const mentionsAccessDenied =
    isAccessDeniedCode ||
    /access denied|missing.*scope|read_locations|write_inventory|read_inventory|write_discounts|read_discounts/i.test(
      message,
    );
  if (!mentionsAccessDenied) return null;
  let scope = fallbackScope;
  if (/read_locations|locations/i.test(message)) scope = 'read_locations';
  else if (/write_inventory/i.test(message)) scope = 'write_inventory';
  else if (/read_inventory/i.test(message)) scope = 'read_inventory';
  else if (/write_discounts/i.test(message)) scope = 'write_discounts';
  else if (/read_discounts/i.test(message)) scope = 'read_discounts';
  if (scope === 'write_discounts' || scope === 'read_discounts') {
    return new MissingScopeError(
      'Store discount permissions need to be updated after the next app update. Re-approve Inkbevel Bulk Editor in Shopify Admin to manage discounts.',
      scope,
    );
  }
  return new MissingScopeError(
    `Store permission update required (${scope}). Re-approve Inkbevel Bulk Editor in Shopify Admin after the next app update.`,
    scope,
  );
}

export async function pushShopifyProductCatalogUpdates(
  shop: string,
  accessToken: string,
  updates: Array<{
    productId: string;
    title?: string;
    status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
    vendor?: string;
    productType?: string;
  }>,
  onProductApplied?: (productId: string) => void,
): Promise<void> {
  const mutation = `
    mutation ProductUpdate($product: ProductUpdateInput!) {
      productUpdate(product: $product) {
        product { id }
        userErrors { field message }
      }
    }
  `;
  const active = updates.filter(
    (u) =>
      u.title !== undefined ||
      u.status !== undefined ||
      u.vendor !== undefined ||
      u.productType !== undefined,
  );
  await runConcurrent(active, MUTATION_CONCURRENCY, async (u) => {
    const product: Record<string, unknown> = { id: u.productId };
    if (u.title !== undefined) product.title = u.title;
    if (u.status !== undefined) product.status = u.status;
    if (u.vendor !== undefined) product.vendor = u.vendor;
    if (u.productType !== undefined) product.productType = u.productType;
    const res = await shopifyGraphql<{
      productUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
    }>(shop, accessToken, mutation, { product });
    const errs = res.productUpdate.userErrors;
    if (errs.length > 0) {
      throw new Error(errs.map((e) => e.message).join('; '));
    }
    onProductApplied?.(u.productId);
  });
}

export async function fetchShopifyLocations(
  shop: string,
  accessToken: string,
): Promise<ShopifyLocation[]> {
  const query = `
    query FetchLocations {
      locations(first: 20) {
        nodes {
          id
          name
          isActive
        }
      }
    }
  `;
  try {
    const data = await shopifyGraphql<{
      locations: { nodes: Array<{ id: string; name: string; isActive: boolean }> };
    }>(shop, accessToken, query);
    return (data.locations?.nodes ?? []).map((loc) => ({
      id: loc.id,
      name: loc.name,
      isActive: Boolean(loc.isActive),
    }));
  } catch (err) {
    const missing = detectMissingScope(err, 'read_locations');
    if (missing) throw missing;
    throw err;
  }
}

export async function fetchShopifyInventoryAtLocation(
  shop: string,
  accessToken: string,
  locationId: string,
  inventoryItemIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const uniqueIds = Array.from(new Set(inventoryItemIds.filter(Boolean)));
  if (uniqueIds.length === 0) return out;
  const query = `
    query FetchInventoryLevels($ids: [ID!]!, $locationId: ID!) {
      nodes(ids: $ids) {
        ... on InventoryItem {
          id
          inventoryLevel(locationId: $locationId) {
            quantities(names: ["available"]) {
              name
              quantity
            }
          }
        }
      }
    }
  `;
  try {
    for (let i = 0; i < uniqueIds.length; i += 100) {
      const batch = uniqueIds.slice(i, i + 100);
      const data = await shopifyGraphql<{
        nodes: Array<{
          id?: string;
          inventoryLevel?: {
            quantities?: Array<{ name: string; quantity: number }>;
          } | null;
        } | null>;
      }>(shop, accessToken, query, { ids: batch, locationId });
      for (const node of data.nodes ?? []) {
        if (!node?.id) continue;
        const avail = node.inventoryLevel?.quantities?.find((q) => q.name === 'available');
        if (avail && Number.isFinite(avail.quantity)) {
          out.set(node.id, avail.quantity);
        }
      }
    }
    return out;
  } catch (err) {
    const missing = detectMissingScope(err, 'read_locations');
    if (missing) throw missing;
    throw err;
  }
}

export async function pushShopifyInventorySetQuantities(
  shop: string,
  accessToken: string,
  locationId: string,
  items: Array<{ inventoryItemId: string; quantity: number }>,
  onBatchApplied?: (inventoryItemIds: string[]) => void,
): Promise<void> {
  const mutation = `
    mutation InventorySetQuantities($input: InventorySetQuantitiesInput!) {
      inventorySetQuantities(input: $input) {
        userErrors { field message code }
      }
    }
  `;
  const valid = items.filter((item) => Boolean(item.inventoryItemId));
  const batches: Array<Array<{ inventoryItemId: string; quantity: number }>> = [];
  for (let i = 0; i < valid.length; i += 100) {
    batches.push(valid.slice(i, i + 100));
  }
  try {
    await runConcurrent(batches, MUTATION_CONCURRENCY, async (batch) => {
      const res = await shopifyGraphql<{
        inventorySetQuantities: {
          userErrors: Array<{ field?: string[]; message: string; code?: string }>;
        };
      }>(shop, accessToken, mutation, {
        input: {
          name: 'available',
          reason: 'correction',
          ignoreCompareQuantity: true,
          quantities: batch.map((b) => ({
            inventoryItemId: b.inventoryItemId,
            locationId,
            quantity: Math.max(0, Math.floor(b.quantity)),
          })),
        },
      });
      const errs = res.inventorySetQuantities.userErrors;
      if (errs.length > 0) {
        throw new Error(errs.map((e) => e.message).join('; '));
      }
      onBatchApplied?.(batch.map((b) => b.inventoryItemId));
    });
  } catch (err) {
    const missing = detectMissingScope(err, 'write_inventory');
    if (missing) throw missing;
    throw err;
  }
}

export async function pushShopifyInventoryAdjustQuantities(
  shop: string,
  accessToken: string,
  locationId: string,
  changes: Array<{ inventoryItemId: string; delta: number }>,
  onBatchApplied?: (inventoryItemIds: string[]) => void,
): Promise<void> {
  const mutation = `
    mutation InventoryAdjustQuantities($input: InventoryAdjustQuantitiesInput!) {
      inventoryAdjustQuantities(input: $input) {
        userErrors { field message code }
      }
    }
  `;
  const valid = changes.filter((item) => Boolean(item.inventoryItemId) && item.delta !== 0);
  const batches: Array<Array<{ inventoryItemId: string; delta: number }>> = [];
  for (let i = 0; i < valid.length; i += 100) {
    batches.push(valid.slice(i, i + 100));
  }
  try {
    await runConcurrent(batches, MUTATION_CONCURRENCY, async (batch) => {
      const res = await shopifyGraphql<{
        inventoryAdjustQuantities: {
          userErrors: Array<{ field?: string[]; message: string; code?: string }>;
        };
      }>(shop, accessToken, mutation, {
        input: {
          name: 'available',
          reason: 'correction',
          changes: batch.map((b) => ({
            inventoryItemId: b.inventoryItemId,
            locationId,
            delta: Math.trunc(b.delta),
          })),
        },
      });
      const errs = res.inventoryAdjustQuantities.userErrors;
      if (errs.length > 0) {
        throw new Error(errs.map((e) => e.message).join('; '));
      }
      onBatchApplied?.(batch.map((b) => b.inventoryItemId));
    });
  } catch (err) {
    const missing = detectMissingScope(err, 'write_inventory');
    if (missing) throw missing;
    throw err;
  }
}

export async function createShopifySubscription(
  shop: string,
  accessToken: string,
  tier: BillingTier,
  interval: BillingInterval,
  returnUrl: string,
  test: boolean,
): Promise<{ confirmationUrl: string; subscriptionId: string }> {
  const plan = PLAN_LIMITS[tier];
  const amount = interval === 'ANNUAL' ? plan.annualPrice : plan.monthlyPrice;
  const mutation = `
    mutation AppSubscriptionCreate(
      $name: String!
      $returnUrl: URL!
      $test: Boolean
      $trialDays: Int
      $lineItems: [AppSubscriptionLineItemInput!]!
    ) {
      appSubscriptionCreate(
        name: $name
        returnUrl: $returnUrl
        test: $test
        trialDays: $trialDays
        replacementBehavior: APPLY_IMMEDIATELY
        lineItems: $lineItems
      ) {
        userErrors { field message }
        confirmationUrl
        appSubscription { id }
      }
    }
  `;

  const res = await shopifyGraphql<{
    appSubscriptionCreate: {
      userErrors: Array<{ message: string }>;
      confirmationUrl: string | null;
      appSubscription: { id: string } | null;
    };
  }>(shop, accessToken, mutation, {
    name: plan.name,
    returnUrl,
    test,
    ...(plan.trialDays > 0 ? { trialDays: plan.trialDays } : {}),
    lineItems: [
      {
        plan: {
          appRecurringPricingDetails: {
            price: { amount, currencyCode: 'USD' },
            interval,
          },
        },
      },
    ],
  });

  const payload = res.appSubscriptionCreate;
  if (payload.userErrors.length > 0 || !payload.confirmationUrl || !payload.appSubscription) {
    throw new Error(payload.userErrors.map((e) => e.message).join('; ') || 'Subscription creation failed');
  }
  return {
    confirmationUrl: payload.confirmationUrl,
    subscriptionId: payload.appSubscription.id,
  };
}

export async function fetchShopPartnerDevelopment(
  shop: string,
  accessToken: string,
): Promise<boolean> {
  const query = `
    query ShopPartnerDevelopment {
      shop {
        plan {
          partnerDevelopment
        }
      }
    }
  `;
  const data = await shopifyGraphql<{
    shop: { plan?: { partnerDevelopment?: boolean } | null } | null;
  }>(shop, accessToken, query);
  return Boolean(data.shop?.plan?.partnerDevelopment);
}

function resolvePlanFromSubscriptionName(name: string): BillingTier | null {
  if (name === PLAN_LIMITS.scale.name || name.endsWith(' Scale')) return 'scale';
  if (name === PLAN_LIMITS.pro.name || name.endsWith(' Pro')) return 'pro';
  if (name === PLAN_LIMITS.growth.name || name.endsWith(' Growth')) return 'growth';
  return null;
}

const PLAN_PRIORITY: Record<BillingTier, number> = {
  growth: 1,
  pro: 2,
  scale: 3,
};

export async function fetchActiveSubscriptionStatus(
  shop: string,
  accessToken: string,
): Promise<{ plan: PlanKey; subscription: ActiveSubscriptionInfo | null }> {
  const query = `
    query ActiveSubscriptions {
      currentAppInstallation {
        activeSubscriptions {
          id
          name
          status
          currentPeriodEnd
          lineItems {
            plan {
              pricingDetails {
                __typename
                ... on AppRecurringPricing {
                  interval
                }
              }
            }
          }
        }
      }
    }
  `;
  const data = await shopifyGraphql<{
    currentAppInstallation: {
      activeSubscriptions: Array<{
        id: string;
        name: string;
        status?: string;
        currentPeriodEnd?: string | null;
        lineItems?: Array<{
          plan?: {
            pricingDetails?: {
              __typename?: string;
              interval?: string;
            } | null;
          } | null;
        }>;
      }>;
    } | null;
  }>(shop, accessToken, query);

  const subs = (data.currentAppInstallation?.activeSubscriptions ?? []).filter(
    (s) => !s.status || s.status === 'ACTIVE',
  );

  let bestTier: BillingTier | null = null;
  let bestSub: (typeof subs)[number] | null = null;
  for (const sub of subs) {
    const tier = resolvePlanFromSubscriptionName(sub.name);
    if (!tier) continue;
    if (!bestTier || PLAN_PRIORITY[tier] > PLAN_PRIORITY[bestTier]) {
      bestTier = tier;
      bestSub = sub;
    }
  }

  if (!bestTier || !bestSub) {
    return { plan: 'free', subscription: null };
  }

  const rawInterval = bestSub.lineItems?.find(
    (item) =>
      item.plan?.pricingDetails?.interval === 'ANNUAL' ||
      item.plan?.pricingDetails?.interval === 'EVERY_30_DAYS',
  )?.plan?.pricingDetails?.interval;

  const interval: BillingInterval | null =
    rawInterval === 'ANNUAL' || rawInterval === 'EVERY_30_DAYS' ? rawInterval : null;

  return {
    plan: bestTier,
    subscription: {
      id: bestSub.id,
      name: bestSub.name,
      status: bestSub.status ?? 'ACTIVE',
      interval,
      currentPeriodEnd: bestSub.currentPeriodEnd ?? null,
    },
  };
}

export async function fetchActiveSubscriptionPlan(
  shop: string,
  accessToken: string,
): Promise<PlanKey> {
  const { plan } = await fetchActiveSubscriptionStatus(shop, accessToken);
  return plan;
}

export async function cancelActiveSubscriptions(
  shop: string,
  accessToken: string,
): Promise<{ cancelledIds: string[]; alreadyFree: boolean }> {
  const listQuery = `
    query ActiveSubscriptionsForCancel {
      currentAppInstallation {
        activeSubscriptions {
          id
          name
          status
          currentPeriodEnd
        }
      }
    }
  `;
  const listData = await shopifyGraphql<{
    currentAppInstallation: {
      activeSubscriptions: Array<{
        id: string;
        name: string;
        status?: string;
        currentPeriodEnd?: string | null;
      }>;
    } | null;
  }>(shop, accessToken, listQuery);

  const activeSubs = (listData.currentAppInstallation?.activeSubscriptions ?? []).filter(
    (s) => !s.status || s.status === 'ACTIVE',
  );
  if (activeSubs.length === 0) {
    return { cancelledIds: [], alreadyFree: true };
  }

  const cancelMutation = `
    mutation AppSubscriptionCancel($id: ID!, $prorate: Boolean) {
      appSubscriptionCancel(id: $id, prorate: $prorate) {
        appSubscription { id status currentPeriodEnd }
        userErrors { field message }
      }
    }
  `;

  type CancelPayload = {
    appSubscriptionCancel: {
      appSubscription: { id: string; status: string; currentPeriodEnd?: string | null } | null;
      userErrors: Array<{ field?: string[] | null; message: string }>;
    };
  };

  const cancelledIds: string[] = [];
  for (const sub of activeSubs) {
    let res = await shopifyGraphql<CancelPayload>(shop, accessToken, cancelMutation, {
      id: sub.id,
      prorate: true,
    });
    let errs = res.appSubscriptionCancel.userErrors ?? [];
    if (errs.length > 0) {
      const isProrationError = errs.some(
        (e) =>
          /prorat/i.test(e.message) ||
          (e.field ?? []).some((f) => /prorat/i.test(f)),
      );
      if (isProrationError) {
        res = await shopifyGraphql<CancelPayload>(shop, accessToken, cancelMutation, {
          id: sub.id,
        });
        errs = res.appSubscriptionCancel.userErrors ?? [];
      }
    }
    if (errs.length > 0) {
      throw new Error(errs.map((e) => e.message).join('; '));
    }
    cancelledIds.push(res.appSubscriptionCancel.appSubscription?.id ?? sub.id);
  }

  return { cancelledIds, alreadyFree: false };
}
