import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import { previewCsvImport } from './csv.js';
import {
  activateShopifyAutoDiscount,
  buildDiscountShareUrl,
  createShopifyAutoDiscount,
  createShopifyDiscount,
  deactivateShopifyAutoDiscount,
  deleteShopifyAutoDiscount,
  fetchShopifyAutoDiscounts,
  fetchShopifyDiscountKind,
  summarizeAutoDiscount,
  summarizeDiscountDraft,
} from './discounts.js';
import {
  buildMarginDriftSummary,
  createDefaultMarginDriftConfig,
  getMarginDriftStatusForShop,
  runMarginDriftCheckForShop,
  validateAndNormalizeMarginDriftConfig,
} from './marginDriftMonitor.js';
import {
  applyMarketsMarginLockJob,
  previewMarketsMarginLockForShop,
} from './marketsMarginLock.js';
import {
  OMNIBUS_METAFIELD_BATCH_SIZE,
  buildOmnibusLedgerResponse,
  buildOmnibusMetafieldsSetInputs,
  checkOmnibusItems,
  chunkArray,
  normalizeOmnibusCurrency,
  recordOmnibusObservations,
  syncOmnibusMetafieldsToShopify,
} from './omnibusLedger.js';
import {
  activateScheduledSale,
  applyBulkCatalogJob,
  applyBulkInventoryJob,
  applyBulkPriceJob,
  applyBulkTagJob,
  applyCsvImportJob,
  applyMarketPriceJob,
  applySafeFloorPricesJob,
  getActiveWeeklyWindowKey,
  getCatalogForShop,
  getInventoryLevelsForShop,
  getLocationsForShop,
  getMarginAuditDiscountsForShop,
  getMarketsForShop,
  getProductHistoryForShop,
  invalidateCatalogCache,
  isPlanEnforced,
  revertJob,
  revertScheduledSale,
  runMarginAuditForShop,
  runSchedulerTick,
  simulateDiscountForShop,
  startScheduler,
  syncActiveSchedulesForShop,
} from './scheduler.js';
import {
  BILLING_PLANS,
  PLAN_LIMITS,
  cancelActiveSubscriptions,
  createShopifySubscription,
  exchangeAccessToken,
  exchangeSessionTokenForOfflineAccessToken,
  fetchActiveSubscriptionPlan,
  fetchActiveSubscriptionStatus,
  fetchShopCurrencyCode,
  fetchShopPartnerDevelopment,
  getValidAccessToken,
  isValidShopDomain,
  normalizePlan,
  verifyQueryHmac,
  verifySessionToken,
  verifyWebhookHmac,
} from './shopify.js';
import { MAX_SCHEDULE_VARIANT_IDS, createStore } from './store.js';
import {
  fetchWidgetTranslationsFromShopify,
  getDemoWidgetTranslationsResponse,
  saveDemoWidgetTranslations,
  saveWidgetTranslationsToShopify,
  validateWidgetTranslationsInput,
} from './widgetTranslations.js';
import {
  ConflictError,
  MissingScopeError,
  PlanLimitError,
  ValidationError,
  parseShopSettingsInput,
  type ActiveSubscriptionInfo,
  type AutoDiscount,
  type BillingInterval,
  type BillingTier,
  type CatalogRule,
  type CreateAutoDiscountInput,
  type CsvGuardrailOptions,
  type DiscountDeliveryMethod,
  type DiscountDraftInput,
  type FilterSpec,
  type InventoryRule,
  type MarginDriftConfig,
  type MarketPriceRule,
  type MarketsMarginLockInput,
  type OmnibusCheckItemInput,
  type PlanKey,
  type PriceJob,
  type PriceRule,
  type ScheduledSale,
  type TagRule,
} from './types.js';

const DEFAULT_SHOP = 'demo-sandbox.myshopify.com';
const SCOPES =
  process.env.SCOPES ||
  'read_products,write_products,read_inventory,write_inventory,read_locations,read_markets,write_markets,read_discounts,write_discounts,read_locales';
const PORT = Number(process.env.PORT) || 8080;
const WEBHOOK_SYNC_TIMEOUT_MS = 3500;
const RATE_LIMIT_WINDOW_MS = 60_000;
const PUBLIC_RATE_LIMIT_MAX = 240;
const IP_RATE_LIMIT_MAX = 120;
const SHOP_RATE_LIMIT_MAX = 60;
const MAX_RATE_LIMIT_KEYS = 10_000;
const BILLING_SYNC_TTL_MS = 60_000;
const tokenExchangeLocks = new Map<string, Promise<void>>();
const billingPlanCache = new Map<
  string,
  { plan: PlanKey; subscription: ActiveSubscriptionInfo | null; expiresAt: number }
>();

// Cloudflare published edge ranges (https://www.cloudflare.com/ips-v4, /ips-v6)
const CLOUDFLARE_RANGES = new net.BlockList();
for (const [addr, prefix] of [
  ['173.245.48.0', 20],
  ['103.21.244.0', 22],
  ['103.22.200.0', 22],
  ['103.31.4.0', 22],
  ['141.101.64.0', 18],
  ['108.162.192.0', 18],
  ['190.93.240.0', 20],
  ['188.114.96.0', 20],
  ['197.234.240.0', 22],
  ['198.41.128.0', 17],
  ['162.158.0.0', 15],
  ['104.16.0.0', 13],
  ['104.24.0.0', 14],
  ['172.64.0.0', 13],
  ['131.0.72.0', 22],
] as const) {
  CLOUDFLARE_RANGES.addSubnet(addr, prefix, 'ipv4');
}
for (const [addr, prefix] of [
  ['2400:cb00::', 32],
  ['2606:4700::', 32],
  ['2803:f800::', 32],
  ['2405:b500::', 32],
  ['2405:8100::', 32],
  ['2a06:98c0::', 29],
  ['2c0f:f248::', 32],
] as const) {
  CLOUDFLARE_RANGES.addSubnet(addr, prefix, 'ipv6');
}

interface RateBucket {
  count: number;
  resetAt: number;
}

// shortcut: in-memory per-instance window; upgrade to Redis/Cloudflare WAF if max-instances grows
const publicRateBuckets = new Map<string, RateBucket>();
const ipRateBuckets = new Map<string, RateBucket>();
const shopRateBuckets = new Map<string, RateBucket>();

function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

function isCloudflareIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return CLOUDFLARE_RANGES.check(ip, 'ipv4');
  if (version === 6) return CLOUDFLARE_RANGES.check(ip, 'ipv6');
  return false;
}

function getClientIp(req: express.Request): string {
  const peerIp = normalizeIp(req.ip || req.socket.remoteAddress || '');
  // Only trust CF-Connecting-IP when GFE-verified peer IP belongs to Cloudflare
  if (peerIp && isCloudflareIp(peerIp)) {
    const cfIp = normalizeIp(req.header('cf-connecting-ip') ?? '');
    if (cfIp && net.isIP(cfIp) !== 0) return cfIp;
  }
  return peerIp || 'unknown';
}

function consumeRateLimit(
  buckets: Map<string, RateBucket>,
  key: string,
  limit: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = buckets.get(key);
  if (existing && existing.resetAt > now) {
    existing.count += 1;
    if (existing.count > limit) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  if (buckets.size >= MAX_RATE_LIMIT_KEYS) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k);
    }
    while (buckets.size >= MAX_RATE_LIMIT_KEYS) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }

  buckets.set(key, { count: 1, resetAt: now + windowMs });
  return { allowed: true, retryAfterSec: 0 };
}

function parseOrigin(urlValue: string | undefined): string | null {
  const raw = urlValue?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function parseSubscriptionWebhookPlan(rawBody: Buffer): PlanKey | null {
  try {
    const parsed = JSON.parse(rawBody.toString('utf8')) as {
      app_subscription?: { name?: string; status?: string };
    };
    const sub = parsed.app_subscription;
    if (!sub) return null;
    const status = String(sub.status ?? '').toUpperCase();
    if (status && status !== 'ACTIVE') return 'free';
    const name = String(sub.name ?? '');
    if (name === PLAN_LIMITS.scale.name || name.endsWith(' Scale')) return 'scale';
    if (name === PLAN_LIMITS.pro.name || name.endsWith(' Pro')) return 'pro';
    if (name === PLAN_LIMITS.growth.name || name.endsWith(' Growth')) return 'growth';
    return 'free';
  } catch {
    return null;
  }
}

const PRODUCTION_FALLBACK_HOST = 'https://price.inkbevel.com';
const CLOUD_RUN_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.a\.run\.app$/;

function resolveHost(req: express.Request): string {
  const configured = process.env.SHOPIFY_APP_URL?.trim() || process.env.HOST?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const host = req.get('host')?.trim();
  if (process.env.NODE_ENV === 'production') {
    const normalized = host?.toLowerCase() ?? '';
    if (normalized === 'price.inkbevel.com' || CLOUD_RUN_HOST_RE.test(normalized)) {
      return `https://${normalized}`;
    }
    return PRODUCTION_FALLBACK_HOST;
  }
  return host ? `${req.protocol}://${host}` : `http://localhost:${PORT}`;
}

function buildEmbeddedAppUrl(
  req: express.Request,
  shop: string,
  params?: Record<string, string>,
): string {
  const apiKey = process.env.SHOPIFY_API_KEY?.trim() ?? '';
  const search = new URLSearchParams(params ?? {});
  if (apiKey && isValidShopDomain(shop)) {
    const handle = shop.replace(/\.myshopify\.com$/i, '');
    const qs = search.toString();
    return `https://admin.shopify.com/store/${encodeURIComponent(handle)}/apps/${encodeURIComponent(apiKey)}/${qs ? `?${qs}` : ''}`;
  }
  search.set('shop', shop);
  return `${resolveHost(req)}/?${search.toString()}`;
}

const OAUTH_STATE_COOKIE = 'inkbevel_oauth_state';
const OAUTH_STATE_TTL_SEC = 600;
const VALID_PRICE_OPS = new Set([
  'keep',
  'decrease_pct',
  'increase_pct',
  'decrease_amt',
  'increase_amt',
  'fixed',
]);
const VALID_MARKET_OPS = new Set([
  'decrease_pct',
  'increase_pct',
  'decrease_amt',
  'increase_amt',
  'fixed',
]);
const VALID_ROUNDINGS = new Set(['none', '99', '95', '00']);
const VALID_COMPARE_AT_MODES = new Set(['keep', 'move_current', 'clear', 'add_pct']);
const VALID_MARGIN_MODES = new Set(['skip', 'clamp']);
const VALID_COST_OPS = new Set(['keep', 'set', 'adjust_pct']);
const VALID_TAG_OPS = new Set(['add', 'remove', 'replace']);

function errorStatus(err: unknown): number {
  if (
    err instanceof PlanLimitError ||
    err instanceof ValidationError ||
    err instanceof ConflictError ||
    err instanceof MissingScopeError
  ) {
    return err.statusCode;
  }
  return 500;
}

function sendApiError(res: express.Response, err: unknown): void {
  if (err instanceof MissingScopeError) {
    res.status(403).json({ error: err.message, missingScope: err.missingScope });
    return;
  }
  const status = errorStatus(err);
  if (status >= 500) {
    console.error('[api-error]', err);
    res.status(status).json({ error: 'Internal server error' });
    return;
  }
  res.status(status).json({ error: (err as Error).message });
}

const VALID_CATALOG_TITLE_OPS = new Set(['keep', 'prefix', 'suffix', 'replace']);
const VALID_CATALOG_STATUSES = new Set(['', 'ACTIVE', 'DRAFT', 'ARCHIVED']);
const VALID_INVENTORY_OPS = new Set(['set', 'increase', 'decrease']);

function validateCsvGuardrail(guardrail: unknown): string | null {
  if (guardrail === undefined || guardrail === null) return null;
  if (typeof guardrail !== 'object' || Array.isArray(guardrail)) {
    return 'guardrail must be an object';
  }
  const g = guardrail as Record<string, unknown>;
  const floor = g.marginFloorPct !== undefined && g.marginFloorPct !== null ? g.marginFloorPct : undefined;
  if (floor !== undefined && (typeof floor !== 'number' || !Number.isFinite(floor) || floor < 0 || floor >= 99)) {
    return 'marginFloorPct must be a finite number between 0 and 98.99';
  }
  const feePct = g.paymentFeePct !== undefined && g.paymentFeePct !== null ? g.paymentFeePct : undefined;
  if (feePct !== undefined && (typeof feePct !== 'number' || !Number.isFinite(feePct) || feePct < 0 || feePct >= 99)) {
    return 'paymentFeePct must be a finite number between 0 and 98.99';
  }
  if (floor !== undefined && feePct !== undefined && floor + feePct >= 99) {
    return 'marginFloorPct + paymentFeePct must be less than 99';
  }
  if (g.paymentFeeFixed !== undefined && g.paymentFeeFixed !== null) {
    if (typeof g.paymentFeeFixed !== 'number' || !Number.isFinite(g.paymentFeeFixed) || g.paymentFeeFixed < 0) {
      return 'paymentFeeFixed must be a non-negative finite number';
    }
  }
  if (g.shippingCost !== undefined && g.shippingCost !== null) {
    if (typeof g.shippingCost !== 'number' || !Number.isFinite(g.shippingCost) || g.shippingCost < 0) {
      return 'shippingCost must be a non-negative finite number';
    }
  }
  if (g.marginFloorMode !== undefined && (typeof g.marginFloorMode !== 'string' || !VALID_MARGIN_MODES.has(g.marginFloorMode))) {
    return 'Invalid marginFloorMode';
  }
  return null;
}

function validateCatalogRule(rule: unknown): string | null {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return 'Catalog rule object is required';
  }
  const r = rule as Record<string, unknown>;
  const titleOp = (r.titleOp as string | undefined) ?? 'keep';
  if (!VALID_CATALOG_TITLE_OPS.has(titleOp)) return 'Invalid titleOp';
  if ((titleOp === 'prefix' || titleOp === 'suffix') && (typeof r.titleValue !== 'string' || !r.titleValue)) {
    return 'titleValue is required for title prefix or suffix';
  }
  if (titleOp === 'replace' && (typeof r.titleFind !== 'string' || !r.titleFind)) {
    return 'titleFind is required for title find & replace';
  }
  if (r.status !== undefined && (typeof r.status !== 'string' || !VALID_CATALOG_STATUSES.has(r.status))) {
    return 'Invalid product status';
  }
  if (r.vendorOp !== undefined && r.vendorOp !== 'keep' && r.vendorOp !== 'set') {
    return 'Invalid vendorOp';
  }
  if (r.productTypeOp !== undefined && r.productTypeOp !== 'keep' && r.productTypeOp !== 'set') {
    return 'Invalid productTypeOp';
  }
  const hasAny =
    titleOp !== 'keep' ||
    Boolean(r.status) ||
    r.vendorOp === 'set' ||
    r.productTypeOp === 'set';
  if (!hasAny) {
    return 'Select at least one catalog field to update';
  }
  return null;
}

function validateInventoryRule(rule: unknown): string | null {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return 'Inventory rule object is required';
  }
  const r = rule as Record<string, unknown>;
  if (typeof r.op !== 'string' || !VALID_INVENTORY_OPS.has(r.op)) {
    return 'Invalid inventory operation';
  }
  if (typeof r.value !== 'number' || !Number.isFinite(r.value) || r.value < 0 || !Number.isInteger(r.value)) {
    return 'Inventory quantity value must be a non-negative integer';
  }
  return null;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function signOAuthState(shop: string, state: string, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ shop, state, exp: Date.now() + OAUTH_STATE_TTL_SEC * 1000 }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOAuthStateCookie(
  cookieVal: string | undefined,
  shop: string,
  state: string,
  secret: string,
): boolean {
  if (!cookieVal || !state || !secret) return false;
  const dotIdx = cookieVal.indexOf('.');
  if (dotIdx <= 0) return false;
  const payload = cookieVal.slice(0, dotIdx);
  const sig = cookieVal.slice(dotIdx + 1);
  if (!sig) return false;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      shop?: unknown;
      state?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.shop !== 'string' ||
      typeof parsed.state !== 'string' ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp <= Date.now()
    ) {
      return false;
    }
    if (parsed.shop !== shop) return false;
    const stateBuf = Buffer.from(state, 'utf8');
    const cookieStateBuf = Buffer.from(parsed.state, 'utf8');
    return (
      stateBuf.length === cookieStateBuf.length &&
      crypto.timingSafeEqual(stateBuf, cookieStateBuf)
    );
  } catch {
    return false;
  }
}

function buildOAuthCookieHeader(value: string, maxAgeSec: number, secure: boolean): string {
  return `${OAUTH_STATE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/callback; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

function validatePriceRule(rule: unknown): string | null {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return 'rule object is required';
  }
  const r = rule as Record<string, unknown>;
  if (typeof r.op !== 'string' || !VALID_PRICE_OPS.has(r.op)) {
    return 'Invalid price rule operation';
  }
  if (typeof r.value !== 'number' || !Number.isFinite(r.value)) {
    return 'Price rule value must be a finite number';
  }
  if (r.op === 'fixed' && r.value <= 0) {
    return 'Fixed price value must be greater than 0';
  }
  if (r.op !== 'keep' && r.op !== 'fixed' && r.value < 0) {
    return 'Price adjustment value must be non-negative';
  }
  if (typeof r.rounding !== 'string' || !VALID_ROUNDINGS.has(r.rounding)) {
    return 'Invalid rounding mode';
  }
  if (typeof r.compareAtMode !== 'string' || !VALID_COMPARE_AT_MODES.has(r.compareAtMode)) {
    return 'Invalid compare-at price mode';
  }
  if (r.compareAtPct !== undefined) {
    if (typeof r.compareAtPct !== 'number' || !Number.isFinite(r.compareAtPct) || r.compareAtPct < 0) {
      return 'compareAtPct must be a non-negative finite number';
    }
  }
  const marginFloor =
    r.marginFloorPct !== undefined && r.marginFloorPct !== null ? r.marginFloorPct : undefined;
  if (marginFloor !== undefined) {
    if (
      typeof marginFloor !== 'number' ||
      !Number.isFinite(marginFloor) ||
      marginFloor < 0 ||
      marginFloor >= 99
    ) {
      return 'marginFloorPct must be a finite number between 0 and 98.99';
    }
  }
  const paymentFeePct =
    r.paymentFeePct !== undefined && r.paymentFeePct !== null ? r.paymentFeePct : undefined;
  if (paymentFeePct !== undefined) {
    if (
      typeof paymentFeePct !== 'number' ||
      !Number.isFinite(paymentFeePct) ||
      paymentFeePct < 0 ||
      paymentFeePct >= 99
    ) {
      return 'paymentFeePct must be a finite number between 0 and 98.99';
    }
  }
  if (
    marginFloor !== undefined &&
    paymentFeePct !== undefined &&
    marginFloor + paymentFeePct >= 99
  ) {
    return 'marginFloorPct + paymentFeePct must be less than 99';
  }
  if (r.paymentFeeFixed !== undefined && r.paymentFeeFixed !== null) {
    if (
      typeof r.paymentFeeFixed !== 'number' ||
      !Number.isFinite(r.paymentFeeFixed) ||
      r.paymentFeeFixed < 0
    ) {
      return 'paymentFeeFixed must be a non-negative finite number';
    }
  }
  if (r.shippingCost !== undefined && r.shippingCost !== null) {
    if (
      typeof r.shippingCost !== 'number' ||
      !Number.isFinite(r.shippingCost) ||
      r.shippingCost < 0
    ) {
      return 'shippingCost must be a non-negative finite number';
    }
  }
  if (r.marginFloorMode !== undefined && (typeof r.marginFloorMode !== 'string' || !VALID_MARGIN_MODES.has(r.marginFloorMode))) {
    return 'Invalid marginFloorMode';
  }
  if (r.includeDiscountStacking !== undefined && typeof r.includeDiscountStacking !== 'boolean') {
    return 'includeDiscountStacking must be a boolean';
  }
  if (r.unitCostOp !== undefined) {
    if (typeof r.unitCostOp !== 'string' || !VALID_COST_OPS.has(r.unitCostOp)) {
      return 'Invalid unitCostOp';
    }
    if (r.unitCostOp === 'set') {
      if (typeof r.unitCostValue !== 'number' || !Number.isFinite(r.unitCostValue) || r.unitCostValue < 0) {
        return 'unitCostValue must be a non-negative finite number when setting unit cost';
      }
    } else if (r.unitCostOp === 'adjust_pct') {
      if (typeof r.unitCostValue !== 'number' || !Number.isFinite(r.unitCostValue)) {
        return 'unitCostValue must be a finite number when adjusting unit cost';
      }
    }
  }
  return null;
}

function parseTagRule(rule: unknown): { normalized?: TagRule; error?: string } {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return { error: 'rule object is required' };
  }
  const r = rule as Record<string, unknown>;
  if (typeof r.op !== 'string' || !VALID_TAG_OPS.has(r.op)) {
    return { error: 'Invalid tag rule operation' };
  }
  const op = r.op as TagRule['op'];
  if (op === 'replace') {
    if (typeof r.replaceFrom !== 'string' || !r.replaceFrom.trim() || typeof r.replaceTo !== 'string') {
      return { error: 'replaceFrom and replaceTo strings are required for tag replacement' };
    }
    const replaceFrom = r.replaceFrom.trim();
    const replaceTo = r.replaceTo.trim();
    if (replaceFrom.includes(',') || replaceTo.includes(',')) {
      return { error: 'Individual tags cannot contain commas' };
    }
    return {
      normalized: {
        op,
        tags: [],
        replaceFrom,
        replaceTo,
      },
    };
  }
  let tags: string[] = [];
  if (Array.isArray(r.tags)) {
    if (r.tags.some((t) => typeof t !== 'string')) {
      return { error: 'tags must be an array of strings' };
    }
    tags = (r.tags as string[]).map((t) => t.trim()).filter(Boolean);
    if (tags.some((t) => t.includes(','))) {
      return { error: 'Individual tags cannot contain commas' };
    }
  } else if (typeof r.tagsInput === 'string') {
    tags = r.tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  if (tags.length === 0) {
    return { error: 'At least one tag is required' };
  }
  return { normalized: { op, tags } };
}

function validateMarketPriceRule(rule: unknown): string | null {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return 'rule object is required';
  }
  const r = rule as Record<string, unknown>;
  if (r.mode !== 'apply' && r.mode !== 'reset') {
    return 'Invalid market price mode';
  }
  if (r.mode === 'reset') return null;
  if (typeof r.op !== 'string' || !VALID_MARKET_OPS.has(r.op)) {
    return 'Invalid market price operation';
  }
  if (typeof r.value !== 'number' || !Number.isFinite(r.value)) {
    return 'Market price value must be a finite number';
  }
  if (r.op === 'fixed' && r.value <= 0) {
    return 'Fixed market price must be greater than 0';
  }
  if (r.op !== 'fixed' && r.value < 0) {
    return 'Market price adjustment value must be non-negative';
  }
  if (typeof r.rounding !== 'string' || !VALID_ROUNDINGS.has(r.rounding)) {
    return 'Invalid rounding mode';
  }
  if (typeof r.compareAtMode !== 'string' || !VALID_COMPARE_AT_MODES.has(r.compareAtMode)) {
    return 'Invalid compare-at price mode';
  }
  if (r.compareAtPct !== undefined) {
    if (typeof r.compareAtPct !== 'number' || !Number.isFinite(r.compareAtPct) || r.compareAtPct < 0) {
      return 'compareAtPct must be a non-negative finite number';
    }
  }
  return null;
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isValidHhmm(value: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return false;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h <= 23 && min >= 0 && min <= 59;
}

const useExternalScheduler =
  Boolean(process.env.K_SERVICE) || process.env.DISABLE_LOCAL_SCHEDULER === 'true';

const store = createStore();
await store.init();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Baseline HTTP security headers (never set X-Frame-Options: DENY; embedded SPA overrides CSP frame-ancestors)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none';");
  next();
});

const STATIC_ALLOWED_ORIGINS = new Set<string>(
  [
    'https://price.inkbevel.com',
    'https://inkbevel.com',
    'https://admin.shopify.com',
    parseOrigin(process.env.SHOPIFY_APP_URL),
    parseOrigin(process.env.HOST),
  ].filter((origin): origin is string => Boolean(origin)),
);

app.use((req, res, next) => {
  const origin = req.header('origin');
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin) {
    const reqHost = req.get('host');
    const selfOrigin = reqHost ? `${req.protocol}://${reqHost}` : null;
    if (STATIC_ALLOWED_ORIGINS.has(origin) || (selfOrigin && origin === selfOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'X-Shopify-Retry-Invalid-Session-Request');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Per-IP rate limit on non-/api routes (/, /health, /privacy, /terms, /assets/*, SPA fallback)
app.use((req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    next();
    return;
  }
  const result = consumeRateLimit(
    publicRateBuckets,
    getClientIp(req),
    PUBLIC_RATE_LIMIT_MAX,
    RATE_LIMIT_WINDOW_MS,
  );
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).send('Too many requests');
    return;
  }
  next();
});

// Per-IP rate limit on /api/* before body parsing (exempts HMAC-verified /api/webhooks/*)
app.use('/api', (req, res, next) => {
  if (req.path === '/webhooks' || req.path.startsWith('/webhooks/')) {
    next();
    return;
  }
  const result = consumeRateLimit(ipRateBuckets, getClientIp(req), IP_RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({ error: 'Too many requests' });
    return;
  }
  next();
});

// Preserve raw body for Shopify webhook HMAC verification while capping payload size
app.use('/api/webhooks', express.raw({ type: 'application/json', limit: '1mb' }));
app.use('/api/csv', express.json({ limit: '5mb' }));
app.use(express.json({ limit: '1mb' }));

function isAuthorizedCron(headerValue: string | undefined): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected || !headerValue) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const providedDigest = crypto.createHash('sha256').update(headerValue).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const PRIVACY_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="canonical" href="https://inkbevel.com/privacy" />
    <title>Inkbevel Bulk Editor Privacy Policy</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: #faf8f4; color: #12211b; line-height: 1.6; }
      main { max-width: 720px; margin: 40px auto; padding: 32px; background: #ffffff; border: 1px solid #ddd7cb; border-radius: 8px; }
      h1 { margin: 0 0 8px; font-size: 24px; }
      h2 { margin: 24px 0 8px; font-size: 16px; }
      p, li { font-size: 14px; color: #3a4d45; }
      a { color: #114232; }
      ul { padding-left: 20px; }
      .meta { font-size: 12px; color: #52665d; margin-bottom: 20px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Inkbevel Bulk Editor Privacy Policy</h1>
      <p class="meta">Inkbevel Bulk Editor by Inkbevel Labs · Effective date: 2026-01-01</p>
      <p>Inkbevel Bulk Editor is a Shopify embedded merchant operations app by Inkbevel Labs for bulk editing prices, compare-at prices, product tags, unit costs, Shopify Markets prices, scheduled flash sales, automatic discounts, and rollback snapshots.</p>
      <h2>Data We Store</h2>
      <ul>
        <li>Your Shopify shop domain (<code>*.myshopify.com</code>) and expiring offline OAuth tokens required to call the Shopify Admin API on your behalf.</li>
        <li>Merchant-initiated bulk price job logs, pre-change rollback snapshots, tag edit logs, and scheduled flash sale rules.</li>
      </ul>
      <h2>Customer Personal Data</h2>
      <p>Inkbevel Bulk Editor does <strong>not</strong> collect, process, or store Shopify customer personal data (such as customer names, emails, addresses, orders, or payment information).</p>
      <h2>Retention &amp; Deletion</h2>
      <p>Rollback snapshots are retained for 7–90 days depending on your plan tier and automatically purged 24 hours after revert. All stored shop credentials, job logs, snapshots, and schedules are deleted automatically upon receiving Shopify's <code>app/uninstalled</code> or <code>shop/redact</code> webhooks. Compliance webhooks (<code>customers/data_request</code>, <code>customers/redact</code>, <code>shop/redact</code>) are verified with HMAC-SHA256.</p>
      <h2>Contact</h2>
      <p>Questions or privacy requests: <a href="mailto:support@inkbevel.com">support@inkbevel.com</a> · <a href="https://inkbevel.com">inkbevel.com</a> · <a href="/terms">Terms of Service</a></p>
    </main>
  </body>
</html>`;

const TERMS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="canonical" href="https://inkbevel.com/terms" />
    <title>Inkbevel Bulk Editor Terms of Service</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; background: #faf8f4; color: #12211b; line-height: 1.6; }
      main { max-width: 720px; margin: 40px auto; padding: 32px; background: #ffffff; border: 1px solid #ddd7cb; border-radius: 8px; }
      h1 { margin: 0 0 8px; font-size: 24px; }
      h2 { margin: 24px 0 8px; font-size: 16px; }
      p, li { font-size: 14px; color: #3a4d45; }
      a { color: #114232; }
      ul { padding-left: 20px; }
      .meta { font-size: 12px; color: #52665d; margin-bottom: 20px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Inkbevel Bulk Editor Terms of Service</h1>
      <p class="meta">Inkbevel Bulk Editor by Inkbevel Labs · Effective date: 2026-01-01</p>
      <p>By installing or using Inkbevel Bulk Editor ("the App"), you agree to these Terms of Service between your Shopify store organization ("Merchant") and Inkbevel Labs ("we", "us").</p>
      <h2>Service Scope &amp; Merchant Responsibility</h2>
      <ul>
        <li>The App modifies Shopify catalog prices, compare-at prices, Markets price lists, unit costs, product tags, and native automatic discounts strictly in response to Merchant-configured rules and schedules.</li>
        <li>Merchants are responsible for reviewing live diff previews, margin floor thresholds, and campaign schedules before applying edits to a live storefront.</li>
      </ul>
      <h2>Plans, Billing &amp; Cancellation</h2>
      <p>Inkbevel Bulk Editor offers a Free tier and paid Monthly or Annual subscriptions billed exclusively through the Shopify Billing API. Upgrades, downgrades, and cancellations are managed inside Shopify Admin; uninstalling the App automatically cancels recurring billing through Shopify and deletes stored shop data.</p>
      <h2>Rollback Snapshots &amp; Availability</h2>
      <p>Pre-change rollback snapshots are retained according to your active plan tier (7–90 days) and purged 24 hours after revert. While we design for safe recovery, Inkbevel Labs is not liable for indirect or consequential loss arising from pricing decisions, third-party API outages, or merchant-authored rules.</p>
      <h2>Contact</h2>
      <p>Support or legal inquiries: <a href="mailto:support@inkbevel.com">support@inkbevel.com</a> · <a href="https://inkbevel.com">inkbevel.com</a> · <a href="/privacy">Privacy Policy</a></p>
    </main>
  </body>
</html>`;

const asyncHandler =
  (
    fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<void>,
  ): express.RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

async function requireEmbeddedSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> {
  const apiKey = process.env.SHOPIFY_API_KEY?.trim() ?? '';
  const apiSecret = process.env.SHOPIFY_API_SECRET?.trim() ?? '';

  if (!apiKey || !apiSecret) {
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'Shopify API credentials are not configured' });
      return;
    }
    const queryShop = typeof req.query.shop === 'string' ? req.query.shop.trim() : '';
    const bodyShop = typeof req.body?.shop === 'string' ? req.body.shop.trim() : '';
    res.locals.shop = queryShop || bodyShop || DEFAULT_SHOP;
    res.locals.sessionToken = undefined;
    next();
    return;
  }

  const authHeader = req.header('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim() ?? '';
  const verified = token ? verifySessionToken(token, apiKey, apiSecret) : null;

  if (!verified) {
    res.setHeader('X-Shopify-Retry-Invalid-Session-Request', '1');
    res.status(401).json({ error: 'Invalid or missing Shopify session token' });
    return;
  }

  res.locals.shop = verified.shop;
  res.locals.sessionToken = token;

  const shopLimit = consumeRateLimit(shopRateBuckets, verified.shop, SHOP_RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!shopLimit.allowed) {
    res.setHeader('Retry-After', String(shopLimit.retryAfterSec));
    res.status(429).json({ error: 'Too many requests for shop' });
    return;
  }

  try {
    const existing = await store.getShop(verified.shop);
    if (!existing) {
      let inflight = tokenExchangeLocks.get(verified.shop);
      if (!inflight) {
        inflight = (async () => {
          const latest = await store.getShop(verified.shop, { bypassCache: true });
          if (latest) return;
          const exchanged = await exchangeSessionTokenForOfflineAccessToken(verified.shop, token);
          const now = new Date().toISOString();
          await store.upsertShop({
            shop: verified.shop,
            accessToken: exchanged.accessToken,
            scope: exchanged.scope,
            refreshToken: exchanged.refreshToken,
            tokenExpiresAt: exchanged.tokenExpiresAt,
            refreshTokenExpiresAt: exchanged.refreshTokenExpiresAt,
            plan: 'free',
            monthlyVariantCount: 0,
            usageMonth: null,
            monthlyRevertCount: 0,
            revertUsageMonth: null,
            installedAt: now,
            updatedAt: now,
          });
        })().finally(() => {
          tokenExchangeLocks.delete(verified.shop);
        });
        tokenExchangeLocks.set(verified.shop, inflight);
      }
      await inflight;
    }
    next();
  } catch {
    res.status(502).json({ error: 'Unable to exchange Shopify session token for shop access token' });
  }
}

app.get('/privacy', (_req, res) => {
  res.status(200).type('html').send(PRIVACY_HTML);
});

app.get('/terms', (_req, res) => {
  res.status(200).type('html').send(TERMS_HTML);
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    mode: store.mode,
    schedulerMode: useExternalScheduler ? 'external' : 'interval',
  });
});

app.post('/api/cron/tick', asyncHandler(async (req, res) => {
  if (!isAuthorizedCron(req.header('x-cron-secret'))) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const result = await runSchedulerTick(store);
    res.json({ ok: true, ...result });
  } catch (err) {
    sendApiError(res, err);
  }
}));

// Shopify OAuth install entry
app.get('/api/auth', (req, res) => {
  const shop = typeof req.query.shop === 'string' ? req.query.shop.trim().toLowerCase() : '';
  if (!isValidShopDomain(shop)) {
    res.status(400).json({ error: 'Invalid shop domain' });
    return;
  }
  const apiKey = process.env.SHOPIFY_API_KEY?.trim();
  const secret = process.env.SHOPIFY_API_SECRET?.trim();
  if (!apiKey || !secret) {
    res.status(503).json({ error: 'Shopify OAuth credentials are not configured' });
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  const host = resolveHost(req);
  const secureCookie = req.secure || req.protocol === 'https' || host.startsWith('https://');
  res.setHeader(
    'Set-Cookie',
    buildOAuthCookieHeader(signOAuthState(shop, state, secret), OAUTH_STATE_TTL_SEC, secureCookie),
  );
  const redirectUri = `${host}/api/auth/callback`;
  const authUrl =
    `https://${shop}/admin/oauth/authorize` +
    `?client_id=${encodeURIComponent(apiKey)}` +
    `&scope=${encodeURIComponent(SCOPES)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&state=${state}`;
  res.redirect(authUrl);
});

// Shopify OAuth callback with HMAC + CSRF state verification
app.get('/api/auth/callback', asyncHandler(async (req, res) => {
  const secret = process.env.SHOPIFY_API_SECRET?.trim() ?? '';
  const query = req.query as Record<string, string | string[] | undefined>;
  const shop = typeof query.shop === 'string' ? query.shop.trim().toLowerCase() : '';
  const code = typeof query.code === 'string' ? query.code : '';
  const state = typeof query.state === 'string' ? query.state : '';
  const host = resolveHost(req);
  const secureCookie = req.secure || req.protocol === 'https' || host.startsWith('https://');
  res.setHeader('Set-Cookie', buildOAuthCookieHeader('', 0, secureCookie));

  if (!isValidShopDomain(shop) || !code || !verifyQueryHmac(query, secret)) {
    res.status(401).json({ error: 'Invalid OAuth callback signature' });
    return;
  }

  const cookies = parseCookies(req.header('cookie'));
  if (!verifyOAuthStateCookie(cookies[OAUTH_STATE_COOKIE], shop, state, secret)) {
    res.status(403).json({ error: 'Invalid or expired OAuth state parameter' });
    return;
  }

  try {
    const tokenResult = await exchangeAccessToken(shop, code);
    const existing = await store.getShop(shop, { bypassCache: true });
    const now = new Date().toISOString();
    if (existing) {
      await store.updateShopTokens(shop, {
        accessToken: tokenResult.accessToken,
        scope: tokenResult.scope,
        refreshToken: tokenResult.refreshToken,
        tokenExpiresAt: tokenResult.tokenExpiresAt,
        refreshTokenExpiresAt: tokenResult.refreshTokenExpiresAt,
      });
    } else {
      await store.upsertShop({
        shop,
        accessToken: tokenResult.accessToken,
        scope: tokenResult.scope,
        refreshToken: tokenResult.refreshToken,
        tokenExpiresAt: tokenResult.tokenExpiresAt,
        refreshTokenExpiresAt: tokenResult.refreshTokenExpiresAt,
        plan: 'free',
        monthlyVariantCount: 0,
        usageMonth: null,
        monthlyRevertCount: 0,
        revertUsageMonth: null,
        installedAt: now,
        updatedAt: now,
      });
    }
    res.redirect(buildEmbeddedAppUrl(req, shop));
  } catch (err) {
    sendApiError(res, err);
  }
}));

// Mandatory Shopify compliance + uninstall webhooks
app.post('/api/webhooks/:topic', asyncHandler(async (req, res) => {
  const secret = process.env.SHOPIFY_API_SECRET ?? '';
  const hmac = req.header('X-Shopify-Hmac-Sha256');
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');

  if (!verifyWebhookHmac(rawBody, hmac, secret)) {
    res.status(401).json({ error: 'Invalid webhook HMAC' });
    return;
  }

  const shop = (req.header('X-Shopify-Shop-Domain') ?? '').trim().toLowerCase();
  const topic = req.params.topic;
  if ((topic === 'uninstalled' || topic === 'shop-redact') && shop) {
    billingPlanCache.delete(shop);
    invalidateCatalogCache(shop);
    await store.deleteShop(shop);
  } else if (topic === 'app-subscriptions-update' && shop) {
    billingPlanCache.delete(shop);
    try {
      const existing = await store.getShop(shop, { bypassCache: true });
      if (existing) {
        let nextPlan: PlanKey | null = null;
        try {
          const accessToken = await getValidAccessToken(store, shop);
          nextPlan = await fetchActiveSubscriptionPlan(shop, accessToken);
        } catch (err) {
          console.error(
            `[webhook:${topic}] live plan query failed for ${shop}; using payload fallback:`,
            err,
          );
          nextPlan = parseSubscriptionWebhookPlan(rawBody);
        }
        if (nextPlan && nextPlan !== normalizePlan(existing.plan)) {
          await store.updateShopPlan(shop, nextPlan);
        }
      }
    } catch (err) {
      console.error(`[webhook:${topic}] subscription sync failed for ${shop}:`, err);
    }
  } else if ((topic === 'products-create' || topic === 'products-update') && shop) {
    invalidateCatalogCache(shop);
    const syncPromise = syncActiveSchedulesForShop(store, shop).catch((err) => {
      console.error(`[webhook:${topic}] schedule sync failed for ${shop}:`, err);
    });
    let timer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), WEBHOOK_SYNC_TIMEOUT_MS);
    });
    const outcome = await Promise.race([syncPromise.then(() => 'done' as const), timeoutPromise]);
    if (timer) clearTimeout(timer);
    if (outcome === 'timeout') {
      console.warn(
        `[webhook:${topic}] schedule sync exceeded ${WEBHOOK_SYNC_TIMEOUT_MS}ms budget for ${shop}; returning 200`,
      );
    }
  }
  res.status(200).json({ ok: true });
}));

app.get('/api/settings', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const settings = await store.getShopSettings(shop);
  res.json({ localePreference: settings.localePreference });
}));

app.put('/api/settings', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const { settings, error } = parseShopSettingsInput(req.body);
  if (error || !settings) {
    res.status(400).json({ error: error ?? 'Invalid settings payload' });
    return;
  }
  const saved = await store.updateShopSettings(shop, settings);
  res.json({ localePreference: saved.localePreference });
}));

app.get('/api/widget-translations', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop) : null;
    if (!session) {
      res.json(getDemoWidgetTranslationsResponse());
      return;
    }
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    const result = await fetchWidgetTranslationsFromShopify(shop, accessToken);
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.put('/api/widget-translations', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const sanitized = validateWidgetTranslationsInput(req.body);
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop) : null;
    if (!session) {
      const saved = saveDemoWidgetTranslations(sanitized);
      res.json({ ok: true, translations: saved });
      return;
    }
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    const saved = await saveWidgetTranslationsToShopify(shop, accessToken, sanitized);
    res.json({ ok: true, translations: saved });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/products', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  try {
    const data = await getCatalogForShop(store, shop, sessionToken, { forceRefresh });
    res.json({ shop, ...data });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/jobs', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const jobs = await store.listJobs(shop);
  res.json({ jobs });
}));

app.get('/api/jobs/product-history', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const productId = typeof req.query.productId === 'string' ? req.query.productId : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 100) : 60;
  try {
    const result = await getProductHistoryForShop(store, shop, { productId, q, limit });
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

function capJobSnapshots(job: PriceJob, limit = 25, offset = 0): PriceJob {
  return {
    ...job,
    snapshotCount: job.snapshotCount ?? job.snapshots.length,
    snapshots: job.snapshots.slice(offset, offset + limit),
  };
}

app.get('/api/jobs/:id', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const jobId = String(req.params.id ?? '');
  const job = await store.getJob(shop, jobId);
  if (!job || job.shop !== shop) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  const returnAll = req.query.all === '1' || req.query.all === 'true';
  if (returnAll) {
    res.json({ job });
    return;
  }
  const rawOffset = Number(req.query.offset);
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 25;
  res.json({ job: capJobSnapshots(job, limit, offset) });
}));

app.post('/api/jobs/price', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, filter, configFilter, rule } = (req.body ?? {}) as {
    title?: string;
    filter: FilterSpec;
    configFilter?: FilterSpec;
    rule: PriceRule;
  };
  const ruleError = validatePriceRule(rule);
  if (ruleError) {
    res.status(400).json({ error: ruleError });
    return;
  }
  try {
    const job = await applyBulkPriceJob(store, {
      shop,
      title: title?.trim() || 'Bulk Price Update',
      kind: 'price',
      filter: filter ?? {},
      configFilter,
      rule,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/jobs/tags', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, filter, configFilter, rule } = (req.body ?? {}) as {
    title?: string;
    filter: FilterSpec;
    configFilter?: FilterSpec;
    rule: unknown;
  };
  const { normalized: normalizedRule, error: ruleError } = parseTagRule(rule);
  if (ruleError || !normalizedRule) {
    res.status(400).json({ error: ruleError ?? 'Invalid tag rule' });
    return;
  }
  try {
    const job = await applyBulkTagJob(store, {
      shop,
      title: title?.trim() || 'Bulk Tag Update',
      filter: filter ?? {},
      configFilter,
      rule: normalizedRule,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/jobs/:id/revert', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const jobId = String(req.params.id ?? '');
    const job = await revertJob(store, shop, jobId, sessionToken);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    if (err instanceof PlanLimitError) {
      res.status(402).json({ error: err.message, code: 'upgrade_required' });
      return;
    }
    sendApiError(res, err);
  }
}));

app.post('/api/csv/preview', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { csv, guardrail } = (req.body ?? {}) as {
    csv?: string;
    guardrail?: CsvGuardrailOptions;
  };
  if (typeof csv !== 'string' || !csv.trim()) {
    res.status(400).json({ error: 'csv content is required' });
    return;
  }
  const guardrailErr = validateCsvGuardrail(guardrail);
  if (guardrailErr) {
    res.status(400).json({ error: guardrailErr });
    return;
  }
  try {
    const { variants, currencyCode } = await getCatalogForShop(store, shop, sessionToken);
    const preview = previewCsvImport(variants, csv, guardrail ?? {}, currencyCode);
    res.json(preview);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/csv/apply', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, csv, guardrail } = (req.body ?? {}) as {
    title?: string;
    csv?: string;
    guardrail?: CsvGuardrailOptions;
  };
  if (typeof csv !== 'string' || !csv.trim()) {
    res.status(400).json({ error: 'csv content is required' });
    return;
  }
  const guardrailErr = validateCsvGuardrail(guardrail);
  if (guardrailErr) {
    res.status(400).json({ error: guardrailErr });
    return;
  }
  try {
    const job = await applyCsvImportJob(store, {
      shop,
      title: title?.trim() || 'CSV Bulk Import',
      csv,
      guardrail,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/catalog/apply', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, filter, rule } = (req.body ?? {}) as {
    title?: string;
    filter: FilterSpec;
    rule: CatalogRule;
  };
  const ruleErr = validateCatalogRule(rule);
  if (ruleErr) {
    res.status(400).json({ error: ruleErr });
    return;
  }
  try {
    const job = await applyBulkCatalogJob(store, {
      shop,
      title: title?.trim() || 'Bulk Catalog Update',
      filter: filter ?? {},
      rule,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/locations', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const data = await getLocationsForShop(store, shop, sessionToken);
    res.json({ shop, ...data });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/inventory/levels', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const locationId = typeof req.query.locationId === 'string' ? req.query.locationId.trim() : '';
  if (!locationId) {
    res.status(400).json({ error: 'locationId is required' });
    return;
  }
  try {
    const data = await getInventoryLevelsForShop(store, shop, locationId, sessionToken);
    res.json({ shop, locationId, ...data });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/inventory/apply', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, locationId, locationName, filter, rule } = (req.body ?? {}) as {
    title?: string;
    locationId?: string;
    locationName?: string;
    filter: FilterSpec;
    rule: InventoryRule;
  };
  if (!locationId?.trim()) {
    res.status(400).json({ error: 'locationId is required' });
    return;
  }
  const ruleErr = validateInventoryRule(rule);
  if (ruleErr) {
    res.status(400).json({ error: ruleErr });
    return;
  }
  try {
    const job = await applyBulkInventoryJob(store, {
      shop,
      title: title?.trim() || 'Bulk Inventory Update',
      locationId: locationId.trim(),
      locationName,
      filter: filter ?? {},
      rule,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/schedules', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const schedules = await store.listSchedules(shop);
  res.json({ schedules });
}));

app.post('/api/schedules', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const {
    name,
    filter,
    rule,
    scheduleType = 'once',
    timezone,
    weeklyDays,
    weeklyStartTime,
    weeklyEndTime,
    syncNewProducts = false,
    startsAt = '',
    endsAt = '',
    autoRevert = true,
  } = (req.body ?? {}) as {
    name: string;
    filter: FilterSpec;
    rule: PriceRule;
    scheduleType?: 'once' | 'weekly';
    timezone?: string;
    weeklyDays?: number[];
    weeklyStartTime?: string;
    weeklyEndTime?: string;
    syncNewProducts?: boolean;
    startsAt?: string;
    endsAt?: string;
    autoRevert?: boolean;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: 'name is required' });
    return;
  }
  const ruleError = validatePriceRule(rule);
  if (ruleError) {
    res.status(400).json({ error: ruleError });
    return;
  }
  const resolvedTz = timezone?.trim() || 'UTC';
  if (scheduleType === 'weekly') {
    if (
      !Array.isArray(weeklyDays) ||
      weeklyDays.length === 0 ||
      weeklyDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
      !weeklyStartTime ||
      !weeklyEndTime ||
      !isValidHhmm(weeklyStartTime) ||
      !isValidHhmm(weeklyEndTime) ||
      weeklyStartTime === weeklyEndTime
    ) {
      res.status(400).json({
        error:
          'weeklyDays (0-6), valid HH:mm weeklyStartTime, and distinct weeklyEndTime are required for weekly schedules',
      });
      return;
    }
    if (!isValidTimeZone(resolvedTz)) {
      res.status(400).json({ error: `Invalid timezone: ${resolvedTz}` });
      return;
    }
  } else if (
    !startsAt ||
    !endsAt ||
    Number.isNaN(new Date(startsAt).getTime()) ||
    Number.isNaN(new Date(endsAt).getTime()) ||
    new Date(endsAt).getTime() <= new Date(startsAt).getTime()
  ) {
    res.status(400).json({ error: 'Valid startsAt and endsAt timestamps (endsAt > startsAt) are required' });
    return;
  }

  const normalizedFilter: FilterSpec = filter ? { ...filter } : {};
  if (normalizedFilter.variantIds !== undefined) {
    if (!Array.isArray(normalizedFilter.variantIds)) {
      res.status(400).json({ error: 'filter.variantIds must be an array of variant IDs' });
      return;
    }
    const dedupedVariantIds = Array.from(
      new Set(
        normalizedFilter.variantIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    if (dedupedVariantIds.length > MAX_SCHEDULE_VARIANT_IDS) {
      res.status(400).json({
        error: `Scheduled sale filter.variantIds supports up to ${MAX_SCHEDULE_VARIANT_IDS.toLocaleString()} explicit variants (${dedupedVariantIds.length.toLocaleString()} provided). Use collection, tag, or vendor filters instead.`,
      });
      return;
    }
    normalizedFilter.variantIds = dedupedVariantIds;
  }

  if (isPlanEnforced()) {
    const session = await store.getShop(shop, { bypassCache: true });
    const limits = PLAN_LIMITS[normalizePlan(session?.plan)];
    if (
      normalizedFilter.variantIds &&
      normalizedFilter.variantIds.length > limits.maxVariantsPerJob
    ) {
      res.status(402).json({
        error: `${limits.name} allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per scheduled sale (${normalizedFilter.variantIds.length.toLocaleString()} selected). Upgrade your plan for larger schedules.`,
      });
      return;
    }
    if (rule.unitCostOp && rule.unitCostOp !== 'keep' && !limits.allowCostEditor) {
      res.status(402).json({
        error: 'Unit cost editing requires Inkbevel Bulk Editor Scale.',
      });
      return;
    }
    if (scheduleType === 'weekly' && !limits.allowWeeklySchedule) {
      res.status(402).json({
        error: `${limits.name} does not include recurring weekly schedules. Upgrade to Inkbevel Bulk Editor Pro or Scale.`,
      });
      return;
    }
    if (Boolean(syncNewProducts) && !limits.allowNewProductSync) {
      res.status(402).json({
        error: `${limits.name} does not include auto-sync for new products. Upgrade to Inkbevel Bulk Editor Pro or Scale.`,
      });
      return;
    }
    if (limits.maxActiveSchedules <= 0) {
      res.status(402).json({
        error: `${limits.name} does not include scheduled flash sales. Upgrade to Inkbevel Bulk Editor Growth or higher.`,
      });
      return;
    }
    const existingSchedules = await store.listSchedules(shop);
    const activeCount = existingSchedules.filter((s) => s.status !== 'reverted').length;
    if (activeCount >= limits.maxActiveSchedules) {
      res.status(402).json({
        error: `${limits.name} supports up to ${limits.maxActiveSchedules} active or scheduled flash sales. Upgrade your plan or delete an existing schedule.`,
      });
      return;
    }
  }

  const sale: ScheduledSale = {
    id: `sale_${crypto.randomBytes(6).toString('hex')}`,
    shop,
    name: name.trim(),
    filter: normalizedFilter,
    rule,
    scheduleType,
    timezone: scheduleType === 'weekly' ? resolvedTz : timezone,
    weeklyDays: scheduleType === 'weekly' ? Array.from(new Set(weeklyDays)).sort() : undefined,
    weeklyStartTime: scheduleType === 'weekly' ? weeklyStartTime : undefined,
    weeklyEndTime: scheduleType === 'weekly' ? weeklyEndTime : undefined,
    lastTriggeredWindowKey: null,
    syncNewProducts: Boolean(syncNewProducts),
    startsAt,
    endsAt,
    autoRevert,
    status: 'scheduled',
    jobId: null,
    createdAt: new Date().toISOString(),
  };
  await store.upsertSchedule(sale);
  res.json({ schedule: sale });
}));

app.get('/api/markets', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const data = await getMarketsForShop(store, shop, sessionToken);
    res.json({ shop, ...data });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/jobs/market-price', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { title, priceListId, filter, rule } = (req.body ?? {}) as {
    title?: string;
    priceListId: string;
    filter: FilterSpec;
    rule: MarketPriceRule;
  };
  if (!priceListId || !rule) {
    res.status(400).json({ error: 'priceListId and rule are required' });
    return;
  }
  const ruleError = validateMarketPriceRule(rule);
  if (ruleError) {
    res.status(400).json({ error: ruleError });
    return;
  }
  try {
    const job = await applyMarketPriceJob(store, {
      shop,
      title: title?.trim() || 'Market Price Update',
      priceListId,
      filter: filter ?? {},
      rule,
      sessionToken,
    });
    res.json({ job: capJobSnapshots(job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

async function resolveShopCurrency(
  shop: string,
  sessionToken: string | undefined,
  fallbackCurrency?: string,
): Promise<string> {
  if (shop !== DEFAULT_SHOP) {
    const session = await store.getShop(shop);
    if (session) {
      try {
        const accessToken = await getValidAccessToken(store, shop, sessionToken);
        return await fetchShopCurrencyCode(shop, accessToken);
      } catch {
        // Fall back to stored ledger currency or USD when Shopify currency lookup fails
      }
    }
  }
  return fallbackCurrency && fallbackCurrency !== 'DEFAULT' ? fallbackCurrency : 'USD';
}

app.get('/api/omnibus/ledger', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const records = await store.listOmnibusLedger(shop);
    const firstCurrency = records.find((r) => r.currency && r.currency !== 'DEFAULT')?.currency;
    const currency = await resolveShopCurrency(shop, sessionToken, firstCurrency);
    res.json(buildOmnibusLedgerResponse(records, currency));
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/omnibus/check', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const body = (req.body ?? {}) as { items?: unknown; currency?: unknown };
  if (!Array.isArray(body.items)) {
    res.status(400).json({ error: 'items array is required' });
    return;
  }
  if (body.items.length > 5000) {
    res.status(400).json({ error: 'Up to 5,000 items may be checked per request' });
    return;
  }
  const normalizedItems: OmnibusCheckItemInput[] = [];
  for (const raw of body.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(400).json({ error: 'Each item must be an object with variantId and price' });
      return;
    }
    const item = raw as Record<string, unknown>;
    if (typeof item.variantId !== 'string' || !item.variantId.trim()) {
      res.status(400).json({ error: 'Each item requires a non-empty variantId' });
      return;
    }
    if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0) {
      res.status(400).json({ error: `Invalid price for variant ${item.variantId}` });
      return;
    }
    if (
      item.compareAtPrice !== undefined &&
      item.compareAtPrice !== null &&
      (typeof item.compareAtPrice !== 'number' ||
        !Number.isFinite(item.compareAtPrice) ||
        item.compareAtPrice < 0)
    ) {
      res.status(400).json({ error: `Invalid compareAtPrice for variant ${item.variantId}` });
      return;
    }
    normalizedItems.push({
      variantId: item.variantId.trim(),
      price: item.price,
      compareAtPrice:
        item.compareAtPrice === undefined || item.compareAtPrice === null
          ? null
          : item.compareAtPrice,
      currency: typeof item.currency === 'string' && item.currency.trim() ? item.currency.trim() : undefined,
    });
  }

  try {
    const records = await store.listOmnibusLedger(shop);
    const defaultCurrency =
      typeof body.currency === 'string' && body.currency.trim()
        ? body.currency.trim()
        : (records.find((r) => r.currency && r.currency !== 'DEFAULT')?.currency ?? 'DEFAULT');
    res.json(checkOmnibusItems(normalizedItems, records, defaultCurrency));
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/omnibus/snapshot-baseline', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const { variants, currencyCode } = await getCatalogForShop(store, shop, sessionToken);
    const nowMs = Date.now();
    const recordedAt = new Date(nowMs).toISOString();
    const observations = variants.map((v) => ({
      variantId: v.id,
      productId: v.productId,
      currency: currencyCode,
      title: v.productTitle,
      variantTitle: v.variantTitle,
      sku: v.sku,
      price: v.price,
      compareAtPrice: v.compareAtPrice,
      recordedAt,
      source: 'baseline' as const,
    }));
    await recordOmnibusObservations(store, shop, observations, nowMs);
    const allRecords = await store.listOmnibusLedger(shop);
    const ledger = buildOmnibusLedgerResponse(allRecords, currencyCode, nowMs);
    res.json({ ...ledger, capturedCount: observations.length });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/omnibus/sync-metafields', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop, { bypassCache: true }) : null;
    const plan = normalizePlan(session?.plan);
    if (isPlanEnforced() && plan === 'free') {
      res.status(403).json({
        error:
          'Syncing 30-day lowest prices to Shopify metafields requires a paid plan (Growth, Pro, or Scale). Upgrade your plan to unlock automated storefront sync.',
        code: 'upgrade_required',
      });
      return;
    }

    const body = (req.body ?? {}) as { variantIds?: unknown };
    const variantIdFilter =
      Array.isArray(body.variantIds) && body.variantIds.length > 0
        ? new Set(body.variantIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
        : null;

    const records = await store.listOmnibusLedger(shop);
    const firstCurrency = records.find((r) => r.currency && r.currency !== 'DEFAULT')?.currency;
    const currency = await resolveShopCurrency(shop, sessionToken, firstCurrency);
    const normalizedStoreCurrency = normalizeOmnibusCurrency(currency);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ledger = buildOmnibusLedgerResponse(records, currency, nowMs);
    const scopedRecords = ledger.records.filter(
      (r) =>
        (r.currency === normalizedStoreCurrency || r.currency === 'DEFAULT') &&
        (!variantIdFilter || variantIdFilter.has(r.variantId)),
    );

    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      const result = await syncOmnibusMetafieldsToShopify(
        shop,
        accessToken,
        scopedRecords,
        nowIso,
        normalizedStoreCurrency,
      );
      res.json({ ...result, syncedAt: nowIso });
      return;
    }

    const inputs = buildOmnibusMetafieldsSetInputs(
      scopedRecords,
      nowIso,
      normalizedStoreCurrency,
    );
    const batches = chunkArray(inputs, OMNIBUS_METAFIELD_BATCH_SIZE);
    res.json({
      syncedCount: inputs.length,
      batchCount: batches.length,
      userErrors: [],
      syncedAt: nowIso,
      simulated: true,
    });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/markets/margin-lock/preview', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const input = (req.body ?? {}) as MarketsMarginLockInput;
  if (!input.priceListId && !input.marketId) {
    res.status(400).json({ error: 'priceListId or marketId is required' });
    return;
  }
  try {
    const result = await previewMarketsMarginLockForShop(store, shop, input, sessionToken);
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/markets/margin-lock/apply', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const input = (req.body ?? {}) as MarketsMarginLockInput;
  if (!input.priceListId && !input.marketId) {
    res.status(400).json({ error: 'priceListId or marketId is required' });
    return;
  }
  try {
    if (isPlanEnforced() && shop !== DEFAULT_SHOP) {
      const session = await store.getShop(shop, { bypassCache: true });
      const limits = PLAN_LIMITS[normalizePlan(session?.plan)];
      if (!limits.allowMarketPrices) {
        res.status(403).json({
          error: 'Shopify Markets Margin-Lock requires Inkbevel Bulk Editor Scale.',
          code: 'upgrade_required',
        });
        return;
      }
    }
    const result = await applyMarketsMarginLockJob(store, {
      shop,
      input,
      sessionToken,
    });
    res.json({ ...result, job: capJobSnapshots(result.job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/margin-drift/status', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  try {
    const status = await getMarginDriftStatusForShop(store, shop);
    res.json(status);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.put('/api/margin-drift/config', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  try {
    const raw = req.body as Partial<MarginDriftConfig> | undefined | null;
    if (isPlanEnforced() && shop !== DEFAULT_SHOP) {
      const session = await store.getShop(shop, { bypassCache: true });
      if (normalizePlan(session?.plan) === 'free') {
        const upgradeError = {
          error:
            'Automated margin drift alerts require a paid Inkbevel Bulk Editor plan (Growth, Pro, or Scale). Upgrade your plan to enable margin drift monitoring.',
          code: 'upgrade_required',
        };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.enabled !== false) {
          res.status(403).json(upgradeError);
          return;
        }
        const existing = await store.getMarginDriftConfig(shop);
        const base = existing ?? createDefaultMarginDriftConfig();
        const clearingWebhook =
          raw.webhookUrl === null ||
          (typeof raw.webhookUrl === 'string' && raw.webhookUrl.trim() === '');
        const updatesPaidSettings =
          (raw.minMarginPct !== undefined && Number(raw.minMarginPct) !== base.minMarginPct) ||
          (raw.feePct !== undefined && Number(raw.feePct) !== base.feePct) ||
          (raw.fixedFee !== undefined && Number(raw.fixedFee) !== base.fixedFee) ||
          (raw.shippingCost !== undefined && Number(raw.shippingCost) !== base.shippingCost) ||
          (raw.cadenceHours !== undefined && Number(raw.cadenceHours) !== base.cadenceHours) ||
          (raw.webhookUrl !== undefined &&
            !clearingWebhook &&
            (typeof raw.webhookUrl !== 'string' ||
              raw.webhookUrl.trim() !== (base.webhookUrl ?? '')));
        if (updatesPaidSettings) {
          res.status(403).json(upgradeError);
          return;
        }
        const nextConfig: MarginDriftConfig = {
          ...base,
          enabled: false,
          ...(clearingWebhook ? { webhookUrl: null } : {}),
        };
        if (existing && (existing.enabled || (clearingWebhook && existing.webhookUrl !== null))) {
          await store.saveMarginDriftConfig(shop, nextConfig);
        }
        const alerts = await store.listMarginDriftAlerts(shop, 30);
        res.json({
          config: nextConfig,
          alerts,
          summary: buildMarginDriftSummary(nextConfig, alerts),
        });
        return;
      }
    }

    const existing = await store.getMarginDriftConfig(shop);
    const config = await validateAndNormalizeMarginDriftConfig(raw, existing);
    await store.saveMarginDriftConfig(shop, config);
    const alerts = await store.listMarginDriftAlerts(shop, 30);
    res.json({
      config,
      alerts,
      summary: buildMarginDriftSummary(config, alerts),
    });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/margin-drift/run', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    if (isPlanEnforced() && shop !== DEFAULT_SHOP) {
      const session = await store.getShop(shop, { bypassCache: true });
      if (normalizePlan(session?.plan) === 'free') {
        res.status(403).json({
          error:
            'Running margin drift checks requires a paid Inkbevel Bulk Editor plan (Growth, Pro, or Scale).',
          code: 'upgrade_required',
        });
        return;
      }
    }
    const result = await runMarginDriftCheckForShop(store, shop, { sessionToken });
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/margin-drift/alerts/:id/ack', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const alertId = String(req.params.id ?? '').trim();
  if (!alertId) {
    res.status(400).json({ error: 'Alert id is required' });
    return;
  }
  try {
    const updated = await store.acknowledgeMarginDriftAlert(shop, alertId);
    if (!updated) {
      res.status(404).json({ error: 'Margin drift alert not found' });
      return;
    }
    const status = await getMarginDriftStatusForShop(store, shop);
    res.json({ alert: updated, ...status });
  } catch (err) {
    sendApiError(res, err);
  }
}));
app.get('/api/discounts', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  try {
    if (shop !== DEFAULT_SHOP) {
      const session = await store.getShop(shop);
      if (session) {
        const accessToken = await getValidAccessToken(store, shop, sessionToken);
        const discounts = await fetchShopifyAutoDiscounts(shop, accessToken);
        res.json({ discounts, connected: true });
        return;
      }
    }
    const discounts = await store.getDemoDiscounts();
    res.json({ discounts, connected: false });
  } catch (err) {
    sendApiError(res, err);
  }
}));

function validateDiscountDraft(
  body: DiscountDraftInput,
  requireCreateFields: boolean,
): string | null {
  if (body.type !== 'code' && body.type !== 'automatic' && body.type !== 'bxgy') {
    return 'Discount type must be code, automatic, or bxgy';
  }
  if (body.scope !== 'all' && body.scope !== 'products' && body.scope !== 'collections') {
    return 'Discount scope must be all, products, or collections';
  }
  if (body.type === 'bxgy') {
    const buyQty = Number(body.buyQuantity ?? 1);
    const getQty = Number(body.getQuantity ?? 1);
    const getPct = Number(body.getDiscountPct ?? 100);
    if (!Number.isInteger(buyQty) || buyQty < 1 || !Number.isInteger(getQty) || getQty < 1) {
      return 'Buy and get quantities must be whole numbers of 1 or more';
    }
    if (!Number.isFinite(getPct) || getPct <= 0 || getPct > 100) {
      return 'Get discount percentage must be between 1 and 100';
    }
  } else {
    if (body.valueType !== 'percentage' && body.valueType !== 'amount') {
      return 'Discount valueType must be percentage or amount';
    }
    const val = Number(body.value);
    if (!Number.isFinite(val) || val < 0 || (requireCreateFields && val <= 0)) {
      return 'Discount value must be a positive number';
    }
    if (body.valueType === 'percentage' && val > 100) {
      return 'Percentage discount must be 100 or less';
    }
  }

  if (requireCreateFields) {
    if (!body.title?.trim()) return 'Discount title is required';
    const method: DiscountDeliveryMethod =
      body.type === 'code'
        ? 'code'
        : body.type === 'automatic'
          ? 'automatic'
          : body.method === 'automatic'
            ? 'automatic'
            : 'code';
    if (method === 'code') {
      const code = (body.code ?? '').trim();
      if (code.length < 2 || code.length > 64) {
        return 'Discount code must be between 2 and 64 characters';
      }
      if (/\s/.test(code)) {
        return 'Discount code cannot contain spaces';
      }
    }
    if (!body.startsAt || Number.isNaN(new Date(body.startsAt).getTime())) {
      return 'A valid start date and time is required';
    }
    if (body.endsAt) {
      const endsMs = new Date(body.endsAt).getTime();
      if (Number.isNaN(endsMs) || endsMs <= new Date(body.startsAt).getTime()) {
        return 'End date must be later than start date';
      }
    }
    if (body.scope === 'products') {
      const ids = Array.from(new Set(body.productIds ?? []));
      if (ids.length === 0) return 'Select at least one product';
      if (ids.length > 250) {
        return `Discounts support up to 250 specific products (${ids.length} selected). Narrow your selection or choose a collection.`;
      }
    }
    if (body.scope === 'collections' && (body.collections ?? []).length === 0) {
      return 'Select at least one collection';
    }
  }
  return null;
}

app.post('/api/discounts/simulate', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const draft = (req.body ?? {}) as DiscountDraftInput;
  const errMsg = validateDiscountDraft(draft, false);
  if (errMsg) {
    res.status(400).json({ error: errMsg });
    return;
  }
  try {
    const { simulation } = await simulateDiscountForShop(store, shop, draft, sessionToken);
    res.json(simulation);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/discounts/create', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const draft = (req.body ?? {}) as DiscountDraftInput;
  const errMsg = validateDiscountDraft(draft, true);
  if (errMsg) {
    res.status(400).json({ error: errMsg });
    return;
  }

  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop, { bypassCache: true }) : null;
    const isLive = Boolean(session);
    const accessToken = isLive ? await getValidAccessToken(store, shop, sessionToken) : '';
    const plan = normalizePlan(session?.plan);
    const limits = PLAN_LIMITS[plan];

    if (isPlanEnforced()) {
      if (plan === 'free') {
        if (draft.type !== 'code') {
          res.status(402).json({
            error:
              'Inkbevel Bulk Editor Free supports 1 basic discount code campaign. Upgrade to Growth or higher for automatic discounts and Buy X Get Y deals.',
          });
          return;
        }
        const existing = isLive
          ? await fetchShopifyAutoDiscounts(shop, accessToken, { activeOnly: true })
          : await store.getDemoDiscounts();
        const activeCount = existing.filter((d) => d.status !== 'EXPIRED').length;
        if (activeCount >= 1) {
          res.status(402).json({
            error:
              'Inkbevel Bulk Editor Free supports up to 1 active discount campaign. Deactivate your current discount or upgrade to Growth for more campaigns.',
          });
          return;
        }
      } else if (limits.maxAutoDiscounts !== null) {
        const existing = isLive
          ? await fetchShopifyAutoDiscounts(shop, accessToken, { activeOnly: true })
          : await store.getDemoDiscounts();
        const activeCount = existing.filter((d) => d.status !== 'EXPIRED').length;
        if (activeCount >= limits.maxAutoDiscounts) {
          res.status(402).json({
            error: `${limits.name} supports up to ${limits.maxAutoDiscounts} active or scheduled discount campaigns. Upgrade your plan for higher limits.`,
          });
          return;
        }
      }
    }

    let simulation = null;
    let allProductIds: string[] = [];
    if (draft.blockIfLoss === true || (draft.type === 'bxgy' && draft.scope === 'all')) {
      const simRes = await simulateDiscountForShop(store, shop, draft, sessionToken);
      simulation = simRes.simulation;
      allProductIds = simRes.allProductIds;
      if (draft.blockIfLoss === true && simulation.lossMakingItemCount > 0) {
        const safeHint =
          draft.type !== 'bxgy' && draft.valueType === 'amount' && simulation.recommendedSafeMaxAmount !== null
            ? `Recommended safe maximum: ${simulation.recommendedSafeMaxAmount} ${simulation.currencyCode}.`
            : simulation.recommendedSafeMaxPct !== null
              ? `Recommended safe maximum: ${simulation.recommendedSafeMaxPct}%.`
              : 'Lower the discount or raise item prices first.';
        res.status(422).json({
          error: `Blocked by margin safety guard: ${simulation.lossMakingItemCount} item(s) would sell at a loss after discount stacking. ${safeHint}`,
          blockedByMarginGuard: true,
          simulation,
        });
        return;
      }
    }

    if (isLive) {
      const currencyCode = await fetchShopCurrencyCode(shop, accessToken);
      const discount = await createShopifyDiscount(
        shop,
        accessToken,
        draft,
        currencyCode,
        allProductIds,
      );
      res.json({
        id: discount.id,
        title: discount.title,
        code: discount.code ?? null,
        status: discount.status,
        shareUrl: discount.shareUrl ?? null,
        discount,
        simulation,
      });
      return;
    }

    const method: DiscountDeliveryMethod =
      draft.type === 'code'
        ? 'code'
        : draft.type === 'automatic'
          ? 'automatic'
          : draft.method === 'automatic'
            ? 'automatic'
            : 'code';
    const cleanCode = method === 'code' ? (draft.code ?? '').trim().toUpperCase() : null;
    const uniqueProductIds = draft.scope === 'products' ? Array.from(new Set(draft.productIds ?? [])) : [];
    const uniqueCollections = draft.scope === 'collections' ? Array.from(new Set(draft.collections ?? [])) : [];
    const startsAtIso = new Date(draft.startsAt ?? Date.now()).toISOString();
    const endsAtIso = draft.endsAt ? new Date(draft.endsAt).toISOString() : null;
    const combinesWith = {
      productDiscounts: Boolean(draft.combinesWith?.productDiscounts),
      orderDiscounts: Boolean(draft.combinesWith?.orderDiscounts),
      shippingDiscounts: Boolean(draft.combinesWith?.shippingDiscounts),
    };
    const idPrefix =
      method === 'code'
        ? 'gid://shopify/DiscountCodeNode/'
        : 'gid://shopify/DiscountAutomaticNode/';
    const discount: AutoDiscount = {
      id: `${idPrefix}${crypto.randomBytes(4).toString('hex')}`,
      title: (draft.title ?? '').trim(),
      status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
      valueType: draft.type === 'bxgy' ? 'bxgy' : draft.valueType,
      value: draft.type === 'bxgy' ? Number(draft.getDiscountPct ?? 100) : Number(draft.value),
      scope: draft.scope,
      productIds: uniqueProductIds,
      productCount: uniqueProductIds.length,
      collections: uniqueCollections,
      startsAt: startsAtIso,
      endsAt: endsAtIso,
      combinesWith,
      summary: summarizeDiscountDraft(draft, 'USD'),
      method,
      category: draft.type === 'bxgy' ? 'bxgy' : 'basic',
      code: cleanCode,
      shareUrl: buildDiscountShareUrl(shop, cleanCode),
      ...(draft.type === 'bxgy'
        ? {
            buyQuantity: Math.max(1, Math.round(Number(draft.buyQuantity ?? 1))),
            getQuantity: Math.max(1, Math.round(Number(draft.getQuantity ?? 1))),
            getDiscountPct: Math.max(1, Math.min(100, Number(draft.getDiscountPct ?? 100))),
          }
        : {}),
    };
    const existingDemo = await store.getDemoDiscounts();
    await store.saveDemoDiscounts([discount, ...existingDemo]);
    res.json({
      id: discount.id,
      title: discount.title,
      code: discount.code ?? null,
      status: discount.status,
      shareUrl: discount.shareUrl ?? null,
      discount,
      simulation,
    });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/discounts/deactivate', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const body = (req.body ?? {}) as { id?: string; method?: DiscountDeliveryMethod };
  const id = String(body.id ?? '').trim();
  if (!id) {
    res.status(400).json({ error: 'Discount id is required' });
    return;
  }
  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop, { bypassCache: true }) : null;
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      await deactivateShopifyAutoDiscount(shop, accessToken, id, body.method);
      res.json({ ok: true, id, status: 'EXPIRED' });
      return;
    }
    const existing = await store.getDemoDiscounts();
    const found = existing.some((d) => d.id === id);
    if (!found) {
      res.status(404).json({ error: 'Discount not found' });
      return;
    }
    const next = existing.map((d) => (d.id === id ? { ...d, status: 'EXPIRED' as const } : d));
    await store.saveDemoDiscounts(next);
    res.json({ ok: true, id, status: 'EXPIRED' });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/margin-audit/discounts', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const includeScheduled =
    req.query.includeScheduled === '1' || req.query.includeScheduled === 'true';
  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop) : null;
    let currencyCode = 'USD';
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      currencyCode = await fetchShopCurrencyCode(shop, accessToken);
    }
    const data = await getMarginAuditDiscountsForShop(store, shop, sessionToken, currencyCode);
    const discounts = includeScheduled
      ? data.discounts
      : data.discounts.filter((d) => d.status === 'ACTIVE');
    res.json({
      discounts,
      collectionMembership: data.collectionMembership,
      currencyCode,
      connected: data.connected,
    });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/margin-audit/scan', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const body = (req.body ?? {}) as {
    feePct?: number;
    fixedFee?: number;
    shippingCost?: number;
    minMarginPct?: number;
    includeScheduled?: boolean;
    proposedPrices?: Record<string, number>;
    rounding?: 'none' | '99';
  };
  if (
    body.proposedPrices !== undefined &&
    (typeof body.proposedPrices !== 'object' ||
      body.proposedPrices === null ||
      Array.isArray(body.proposedPrices))
  ) {
    res.status(400).json({ error: 'proposedPrices must be a map of variantId to numeric price' });
    return;
  }
  try {
    const result = await runMarginAuditForShop(store, shop, body, sessionToken);
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/margin-audit/apply-safe-prices', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const body = (req.body ?? {}) as {
    variantIds?: unknown;
    feePct?: number;
    fixedFee?: number;
    shippingCost?: number;
    minMarginPct?: number;
    includeScheduled?: boolean;
    rounding?: 'none' | '99';
  };
  if (
    !Array.isArray(body.variantIds) ||
    body.variantIds.length === 0 ||
    body.variantIds.some((id) => typeof id !== 'string' || !id.trim())
  ) {
    res.status(400).json({ error: 'variantIds must be a non-empty array of variant IDs' });
    return;
  }

  if (isPlanEnforced()) {
    const session = await store.getShop(shop, { bypassCache: true });
    const plan = normalizePlan(session?.plan);
    if (plan === 'free') {
      res.status(403).json({
        error:
          'Applying 1-click safe floor prices requires a paid Inkbevel Bulk Editor plan (Growth, Pro, or Scale). Upgrade your plan to apply safe floor updates.',
        code: 'upgrade_required',
      });
      return;
    }
  }

  try {
    const result = await applySafeFloorPricesJob(store, {
      shop,
      variantIds: body.variantIds as string[],
      options: {
        feePct: body.feePct,
        fixedFee: body.fixedFee,
        shippingCost: body.shippingCost,
        minMarginPct: body.minMarginPct,
        includeScheduled: body.includeScheduled,
        rounding: body.rounding,
      },
      sessionToken,
    });
    res.json({ ...result, job: capJobSnapshots(result.job) });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/discounts', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const input = (req.body ?? {}) as CreateAutoDiscountInput;
  if (
    !input?.title?.trim() ||
    !input.startsAt ||
    Number.isNaN(new Date(input.startsAt).getTime()) ||
    !Number.isFinite(Number(input.value)) ||
    Number(input.value) <= 0
  ) {
    res.status(400).json({ error: 'title, valid startsAt, and positive value are required' });
    return;
  }
  if (input.endsAt) {
    const endsMs = new Date(input.endsAt).getTime();
    if (Number.isNaN(endsMs) || endsMs <= new Date(input.startsAt).getTime()) {
      res.status(400).json({ error: 'endsAt must be a valid timestamp later than startsAt' });
      return;
    }
  }
  if (input.valueType !== 'percentage' && input.valueType !== 'amount') {
    res.status(400).json({ error: 'Invalid discount valueType' });
    return;
  }
  if (input.valueType === 'percentage' && Number(input.value) > 100) {
    res.status(400).json({ error: 'Percentage discount value must be 100 or less' });
    return;
  }
  if (input.scope !== 'all' && input.scope !== 'products') {
    res.status(400).json({ error: 'Invalid discount scope' });
    return;
  }
  const uniqueProductIds = input.scope === 'all' ? [] : Array.from(new Set(input.productIds ?? []));
  if (input.scope === 'products' && uniqueProductIds.length === 0) {
    res.status(400).json({
      error: 'Select at least one product when discount scope is specific products',
    });
    return;
  }
  if (input.scope === 'products' && uniqueProductIds.length > 250) {
    res.status(400).json({
      error: `Shopify automatic discounts support up to 250 specific products per discount (${uniqueProductIds.length} selected). Narrow your filter or apply to all products.`,
    });
    return;
  }

  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop, { bypassCache: true }) : null;
    const isLive = Boolean(session);
    const accessToken = isLive ? await getValidAccessToken(store, shop, sessionToken) : '';

    if (isPlanEnforced()) {
      const limits = PLAN_LIMITS[normalizePlan(session?.plan)];
      if (limits.maxAutoDiscounts !== null) {
        if (limits.maxAutoDiscounts <= 0) {
          res.status(402).json({
            error: `${limits.name} does not include automatic product discounts. Upgrade to Inkbevel Bulk Editor Growth or higher.`,
          });
          return;
        }
        const existing = isLive
          ? await fetchShopifyAutoDiscounts(shop, accessToken, { activeOnly: true })
          : await store.getDemoDiscounts();
        const activeCount = existing.filter((d) => d.status !== 'EXPIRED').length;
        if (activeCount >= limits.maxAutoDiscounts) {
          res.status(402).json({
            error: `${limits.name} supports up to ${limits.maxAutoDiscounts} active or scheduled automatic discounts. Upgrade your plan for higher limits.`,
          });
          return;
        }
      }
    }

    if (isLive) {
      const currencyCode = await fetchShopCurrencyCode(shop, accessToken);
      const discount = await createShopifyAutoDiscount(shop, accessToken, input, currencyCode);
      res.json({ discount });
      return;
    }

    const existingDemo = await store.getDemoDiscounts();
    const discount: AutoDiscount = {
      id: `gid://shopify/DiscountAutomaticNode/${crypto.randomBytes(4).toString('hex')}`,
      title: input.title.trim(),
      status: new Date(input.startsAt).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
      valueType: input.valueType,
      value: Number(input.value),
      scope: input.scope,
      productIds: uniqueProductIds,
      productCount: uniqueProductIds.length,
      startsAt: new Date(input.startsAt).toISOString(),
      endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
      combinesWith: input.combinesWith,
      summary: summarizeAutoDiscount(input, 'USD'),
    };
    await store.saveDemoDiscounts([discount, ...existingDemo]);
    res.json({ discount });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/discounts/:id/action', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const id = String(req.params.id ?? '');
  const { action, method } = (req.body ?? {}) as {
    action: 'activate' | 'deactivate' | 'delete';
    method?: DiscountDeliveryMethod;
  };
  if (action !== 'activate' && action !== 'deactivate' && action !== 'delete') {
    res.status(400).json({ error: 'Unsupported action' });
    return;
  }

  try {
    const session = shop !== DEFAULT_SHOP ? await store.getShop(shop, { bypassCache: true }) : null;
    const isLive = Boolean(session);
    const accessToken = isLive ? await getValidAccessToken(store, shop, sessionToken) : '';

    let resolvedMethod: DiscountDeliveryMethod | undefined = method;

    if (action === 'activate' && isPlanEnforced()) {
      const plan = normalizePlan(session?.plan);
      const limits = PLAN_LIMITS[plan];
      const existing = isLive
        ? await fetchShopifyAutoDiscounts(shop, accessToken, { activeOnly: true })
        : await store.getDemoDiscounts();
      const target = existing.find((d) => d.id === id);
      const activeOtherCount = existing.filter(
        (d) => d.id !== id && d.status !== 'EXPIRED',
      ).length;
      if (plan === 'free') {
        const verifiedKind = target
          ? { method: target.method, category: target.category }
          : isLive
            ? await fetchShopifyDiscountKind(shop, accessToken, id)
            : null;
        const isCodeBasic =
          verifiedKind?.method === 'code' &&
          verifiedKind?.category === 'basic' &&
          target?.valueType !== 'bxgy';
        if (!isCodeBasic) {
          res.status(402).json({
            error:
              'Inkbevel Bulk Editor Free supports 1 basic discount code campaign. Upgrade to Growth or higher for automatic discounts and Buy X Get Y deals.',
          });
          return;
        }
        resolvedMethod = 'code';
        if (activeOtherCount >= 1) {
          res.status(402).json({
            error:
              'Inkbevel Bulk Editor Free supports up to 1 active discount campaign. Deactivate your current discount or upgrade to Growth for more campaigns.',
          });
          return;
        }
      } else if (limits.maxAutoDiscounts !== null && activeOtherCount >= limits.maxAutoDiscounts) {
        res.status(402).json({
          error: `${limits.name} supports up to ${limits.maxAutoDiscounts} active or scheduled discount campaigns. Upgrade your plan for higher limits.`,
        });
        return;
      }
    }

    if (isLive) {
      if (action === 'activate') await activateShopifyAutoDiscount(shop, accessToken, id, resolvedMethod);
      else if (action === 'deactivate') await deactivateShopifyAutoDiscount(shop, accessToken, id, method);
      else await deleteShopifyAutoDiscount(shop, accessToken, id, method);
      res.json({ ok: true });
      return;
    }

    const existing = await store.getDemoDiscounts();
    const found = existing.some((d) => d.id === id);
    if (!found) {
      res.status(404).json({ error: 'Discount not found' });
      return;
    }
    const next =
      action === 'delete'
        ? existing.filter((d) => d.id !== id)
        : existing.map((d) =>
            d.id === id
              ? { ...d, status: action === 'activate' ? ('ACTIVE' as const) : ('EXPIRED' as const) }
              : d,
          );
    await store.saveDemoDiscounts(next);
    res.json({ ok: true });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/schedules/:id/action', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const { action } = (req.body ?? {}) as { action: 'start' | 'revert' | 'delete' };
  const scheduleId = String(req.params.id ?? '');
  const sale = await store.getSchedule(scheduleId);
  if (!sale || sale.shop !== shop) {
    res.status(404).json({ error: 'Schedule not found' });
    return;
  }
  try {
    if (action === 'start') {
      const windowKey =
        sale.scheduleType === 'weekly'
          ? (getActiveWeeklyWindowKey(new Date(), sale) ?? 'manual')
          : undefined;
      const updated = await activateScheduledSale(store, sale, sessionToken, windowKey);
      res.json({ schedule: updated });
      return;
    }
    if (action === 'revert') {
      const updated = await revertScheduledSale(store, sale, sessionToken);
      res.json({ schedule: updated });
      return;
    }
    if (action === 'delete') {
      await store.deleteSchedule(sale.id);
      res.json({ ok: true });
      return;
    }
    res.status(400).json({ error: 'Unsupported action' });
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.get('/api/billing/plans', (_req, res) => {
  res.json({ plans: BILLING_PLANS, limits: PLAN_LIMITS });
});

app.get('/api/billing/status', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const forceRefresh = req.query.refresh === '1';
  const session = await store.getShop(shop, { bypassCache: true });
  let plan: PlanKey = normalizePlan(session?.plan);
  let subscription: ActiveSubscriptionInfo | null = null;

  if (session) {
    const cached = !forceRefresh ? billingPlanCache.get(shop) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      plan = cached.plan;
      subscription = cached.subscription;
    } else {
      try {
        const accessToken = await getValidAccessToken(store, shop, sessionToken);
        const live = await fetchActiveSubscriptionStatus(shop, accessToken);
        if (billingPlanCache.size >= MAX_RATE_LIMIT_KEYS) billingPlanCache.clear();
        billingPlanCache.set(shop, {
          plan: live.plan,
          subscription: live.subscription,
          expiresAt: Date.now() + BILLING_SYNC_TTL_MS,
        });
        subscription = live.subscription;
        if (live.plan !== plan) {
          plan = live.plan;
          await store.updateShopPlan(shop, plan);
        }
      } catch {
        // Fall back gracefully to stored plan when Shopify Billing API is unreachable
      }
    }
  }

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthlyVariantCount =
    session && session.usageMonth === currentMonth ? (session.monthlyVariantCount ?? 0) : 0;
  const monthlyRevertCount =
    session && session.revertUsageMonth === currentMonth ? (session.monthlyRevertCount ?? 0) : 0;

  res.json({
    plan,
    subscription,
    limits: PLAN_LIMITS[plan],
    monthlyVariantCount,
    monthlyRevertCount,
    usageMonth: currentMonth,
  });
}));

app.post('/api/billing/subscribe', requireEmbeddedSession, asyncHandler(async (req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  // Server-controlled only: never allow client payloads to force test billing in production
  const forceTest = process.env.SHOPIFY_BILLING_TEST === 'true';
  const {
    tier,
    interval = 'EVERY_30_DAYS',
  } = (req.body ?? {}) as {
    tier: BillingTier;
    interval?: BillingInterval;
  };
  if (tier !== 'growth' && tier !== 'pro' && tier !== 'scale') {
    res.status(400).json({ error: 'Invalid billing tier' });
    return;
  }
  if (interval !== 'EVERY_30_DAYS' && interval !== 'ANNUAL') {
    res.status(400).json({ error: 'Invalid billing interval' });
    return;
  }
  const session = await store.getShop(shop, { bypassCache: true });
  if (!session) {
    res.status(400).json({
      error: 'Connect a Shopify store via OAuth before creating a Shopify Billing API subscription',
    });
    return;
  }
  try {
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    // Auto-enable test charges for Shopify Partner development stores (including App Review) when production billing is live
    const test = forceTest || (await fetchShopPartnerDevelopment(shop, accessToken));
    const returnUrl = buildEmbeddedAppUrl(req, shop, { plan: tier });
    const result = await createShopifySubscription(shop, accessToken, tier, interval, returnUrl, test);
    res.json(result);
  } catch (err) {
    sendApiError(res, err);
  }
}));

app.post('/api/billing/cancel', requireEmbeddedSession, asyncHandler(async (_req, res) => {
  const shop = res.locals.shop as string;
  const sessionToken = res.locals.sessionToken as string | undefined;
  const session = await store.getShop(shop, { bypassCache: true });
  if (!session) {
    res.status(400).json({
      error: 'Connect a Shopify store via OAuth before cancelling a Shopify Billing API subscription',
    });
    return;
  }
  try {
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    const { cancelledIds, alreadyFree } = await cancelActiveSubscriptions(shop, accessToken);
    billingPlanCache.delete(shop);
    await store.updateShopPlan(shop, 'free');

    let plan: PlanKey = 'free';
    let subscription: ActiveSubscriptionInfo | null = null;
    try {
      const live = await fetchActiveSubscriptionStatus(shop, accessToken);
      plan = live.plan;
      subscription = live.subscription;
      if (plan !== 'free') {
        await store.updateShopPlan(shop, plan);
      }
    } catch {
      // Keep confirmed free state when live re-check fails right after cancellation
    }

    if (billingPlanCache.size >= MAX_RATE_LIMIT_KEYS) billingPlanCache.clear();
    billingPlanCache.set(shop, {
      plan,
      subscription,
      expiresAt: Date.now() + BILLING_SYNC_TTL_MS,
    });

    const refreshedSession = await store.getShop(shop, { bypassCache: true });
    const currentMonth = new Date().toISOString().slice(0, 7);
    const monthlyVariantCount =
      refreshedSession && refreshedSession.usageMonth === currentMonth
        ? (refreshedSession.monthlyVariantCount ?? 0)
        : 0;
    const monthlyRevertCount =
      refreshedSession && refreshedSession.revertUsageMonth === currentMonth
        ? (refreshedSession.monthlyRevertCount ?? 0)
        : 0;

    const billing = {
      plan,
      subscription,
      limits: PLAN_LIMITS[plan],
      monthlyVariantCount,
      monthlyRevertCount,
      usageMonth: currentMonth,
    };

    res.json({
      ok: true,
      plan,
      subscription,
      cancelledIds,
      alreadyFree,
      billing,
    });
  } catch (err) {
    sendApiError(res, err);
  }
}));

// Serve built SPA in production / Docker
const webDist = path.resolve(process.cwd(), '../web/dist');
if (fs.existsSync(webDist)) {
  const indexHtmlPath = path.join(webDist, 'index.html');
  const rawIndexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';
  const apiKey = process.env.SHOPIFY_API_KEY?.trim() ?? '';
  const appBridgeHead = apiKey
    ? `<meta name="shopify-api-key" content="${escapeHtmlAttr(apiKey)}" />\n    <script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>\n    `
    : '';
  const polarisScriptPattern = /<script\s+src="https:\/\/cdn\.shopify\.com\/shopifycloud\/polaris-2\.js"><\/script>/i;
  const renderedIndexHtml = appBridgeHead
    ? polarisScriptPattern.test(rawIndexHtml)
      ? rawIndexHtml.replace(polarisScriptPattern, (match) => `${appBridgeHead}${match}`)
      : rawIndexHtml.replace(/<head>/i, `<head>\n    ${appBridgeHead}`)
    : rawIndexHtml;

  app.use('/assets', express.static(path.join(webDist, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(webDist, { index: false }));

  const serveSpaHtml: express.RequestHandler = (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const shop = typeof req.query.shop === 'string' ? req.query.shop.trim().toLowerCase() : '';
    const frameAncestors =
      shop && isValidShopDomain(shop)
        ? `frame-ancestors https://${shop} https://admin.shopify.com;`
        : "frame-ancestors 'none';";
    const csp = [
      "default-src 'self';",
      "script-src 'self' https://cdn.shopify.com;",
      "style-src 'self' 'unsafe-inline' https://cdn.shopify.com;",
      "font-src 'self' data: https://cdn.shopify.com;",
      "img-src 'self' data: blob: https://cdn.shopify.com https://*.shopify.com https://*.shopifycdn.com;",
      "connect-src 'self' https://cdn.shopify.com https://*.myshopify.com https://monorail-edge.shopifysvc.com;",
      frameAncestors,
    ].join(' ');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).type('html').send(renderedIndexHtml);
  };

  app.get('/', serveSpaHtml);
  app.get('*', serveSpaHtml);
}

app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 500;
  const type = typeof (err as { type?: unknown })?.type === 'string' ? (err as { type: string }).type : '';
  if (type === 'entity.too.large' || status === 413) {
    res.status(413).json({ error: 'Request payload too large' });
    return;
  }
  if (type === 'entity.parse.failed' || status === 400) {
    res.status(400).json({ error: 'Invalid JSON request body' });
    return;
  }
  if (req.path.startsWith('/api/')) {
    if (errorStatus(err) < 500) {
      sendApiError(res, err);
      return;
    }
    if (status >= 500) console.error('[api-error]', err);
    res.status(status).json({ error: 'Internal server error' });
    return;
  }
  next(err);
});

const schedulerTimer = useExternalScheduler ? null : startScheduler(store);
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `Inkbevel Bulk Editor server listening on 0.0.0.0:${PORT} (store=${store.mode}, scheduler=${useExternalScheduler ? 'external' : 'interval'})`,
  );
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (schedulerTimer) clearInterval(schedulerTimer);
  server.close(async () => {
    try {
      await store.close();
    } finally {
      process.exit(0);
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
