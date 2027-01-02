import {
  createSandboxCatalog,
  createSeedDiscounts,
  createSeedJobs,
  createSeedMarginDriftAlerts,
  createSeedMarginDriftConfig,
  createSeedMarkets,
  createSeedOmnibusLedger,
  createSeedSchedules,
  createSeedStoreDiscounts,
} from '../data/sandboxCatalog';
import { previewCsvImportLocal } from './csv';
import {
  detectUiLocale,
  normalizeLocalePreference,
  type LocalePreference,
} from './i18n';
import {
  autoDiscountToStoreDiscount,
  evaluateVariantWithDiscounts,
  normalizeMarginAuditAssumptions,
  runClientMarginAudit,
  simulateClientDraftDiscount,
  type MarginAuditScanOptions,
} from './marginAuditEngine';
import {
  buildMarginDriftStatus,
  computeMarketsMarginLockPreview,
  evaluateSandboxMarginDrift,
  validateClientWebhookUrl,
} from './marginTools';
import {
  OMNIBUS_METAFIELD_BATCH_SIZE,
  buildOmnibusLedgerResponse,
  checkOmnibusItems,
  mergeOmnibusObservation,
  omnibusRecordKey,
} from './omnibus';
import {
  clampToCharmFloor,
  computeCatalogChange,
  computeInventoryChange,
  computeMarketPriceSnapshot,
  computePriceChange,
  computeTagChange,
  filterVariants,
  formatMoneyAmount,
  getFilterCollections,
  normalizeCompareAt,
  summarizeAutoDiscount,
  summarizeCatalogRule,
  summarizeFilter,
  summarizeInventoryRule,
  summarizeMarketPriceRule,
  summarizePriceRule,
  summarizeTagRule,
} from './priceEngine';
import type {
  ActiveSubscriptionInfo,
  AutoDiscount,
  BillingInterval,
  BillingTier,
  CatalogRule,
  CollectionMembershipMap,
  CreateAutoDiscountInput,
  CsvGuardrailOptions,
  CsvPreviewResult,
  DiscountDeliveryMethod,
  DiscountDraftInput,
  DiscountSimulationResult,
  FilterSpec,
  InventoryRule,
  JobRuleConfig,
  MarginAuditScanResult,
  MarginDriftAlert,
  MarginDriftConfig,
  MarginDriftStatus,
  MarketCatalogInfo,
  MarketPriceRule,
  MarketsMarginLockInput,
  OmnibusCheckItemInput,
  OmnibusCheckResponse,
  OmnibusLedgerRecord,
  OmnibusLedgerResponse,
  OmnibusMetafieldSyncResult,
  OmnibusObservationSource,
  PlanKey,
  PlanLimits,
  PriceJob,
  PriceRule,
  ProductHistoryEntry,
  ProductVariant,
  ScheduledSale,
  ShopifyLocation,
  ShopLocaleInfo,
  SnapshotItem,
  StoreDiscount,
  TagRule,
  WidgetLocaleStrings,
  WidgetTranslationsMap,
  WidgetTranslationsResponse,
} from '../types';

const SANDBOX_LOCATIONS: ShopifyLocation[] = [
  { id: 'gid://shopify/Location/7001', name: 'Main Warehouse (Brooklyn)', isActive: true },
  { id: 'gid://shopify/Location/7002', name: 'SoHo Flagship Store', isActive: true },
];

const STORAGE_KEY = 'inkbevel_price_sandbox_v1';
const WIDGET_TRANSLATIONS_STORAGE_KEY = 'inkbevel_widget_translations_v1';

const SANDBOX_SHOP_LOCALES: ShopLocaleInfo[] = [
  { locale: 'en', name: 'English', primary: true, published: true },
  { locale: 'ko', name: '한국어', primary: false, published: true },
  { locale: 'ja', name: '日本語', primary: false, published: true },
  { locale: 'fr', name: 'Français', primary: false, published: true },
];

const WIDGET_STRING_KEYS: readonly (keyof WidgetLocaleStrings)[] = [
  'savePercent',
  'saveAmount',
  'saveBoth',
  'headline',
  'expiredMessage',
  'days',
  'hours',
  'minutes',
  'seconds',
  'daysShort',
  'hoursShort',
  'minutesShort',
  'secondsShort',
] as const;

const DEFAULT_FREE_LIMITS: PlanLimits = {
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
};

function sandboxLimitsForPlan(plan: PlanKey): PlanLimits {
  const retentionByPlan: Record<PlanKey, number> = {
    free: 7,
    growth: 30,
    pro: 60,
    scale: 90,
  };
  return {
    name: `Inkbevel Bulk Editor ${plan.charAt(0).toUpperCase() + plan.slice(1)}`,
    monthlyPrice: plan === 'growth' ? 9.99 : plan === 'pro' ? 19.99 : plan === 'scale' ? 39.99 : 0,
    annualPrice: plan === 'growth' ? 84 : plan === 'pro' ? 168 : plan === 'scale' ? 336 : 0,
    trialDays: 0,
    maxVariantsPerJob: 15000,
    monthlyVariantLimit: null,
    maxMonthlyReverts: plan === 'free' ? 1 : null,
    maxActiveSchedules: 50,
    maxAutoDiscounts: null,
    allowWeeklySchedule: true,
    allowNewProductSync: true,
    allowCostEditor: true,
    allowMarketPrices: true,
    maxSnapshotJobs: 25,
    snapshotRetentionDays: retentionByPlan[plan],
    maxSnapshotRows: 375000,
  };
}

function currentUsageMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function getPlanParam(): PlanKey | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('plan')?.toLowerCase();
  if (raw === 'free' || raw === 'growth' || raw === 'pro' || raw === 'scale') {
    return raw;
  }
  return null;
}

interface SandboxState {
  variants: ProductVariant[];
  jobs: PriceJob[];
  schedules: ScheduledSale[];
  markets?: MarketCatalogInfo[];
  discounts?: AutoDiscount[];
  omnibusLedger?: OmnibusLedgerRecord[];
  marginDriftConfig?: MarginDriftConfig;
  marginDriftAlerts?: MarginDriftAlert[];
  plan?: PlanKey;
  billingInterval?: BillingInterval | null;
  monthlyRevertCount?: number;
  revertUsageMonth?: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly missingScope?: string;

  constructor(message: string, status: number, missingScope?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.missingScope = missingScope;
  }
}

export interface WorkspaceSnapshot {
  mode: 'live' | 'sandbox';
  shop: string;
  currencyCode: string;
  variants: ProductVariant[];
  jobs: PriceJob[];
  schedules: ScheduledSale[];
  markets: MarketCatalogInfo[];
  discounts: AutoDiscount[];
  omnibusLedger: OmnibusLedgerResponse;
  marginDrift: MarginDriftStatus;
  plan: PlanKey;
  subscription: ActiveSubscriptionInfo | null;
  limits: PlanLimits;
  monthlyVariantCount: number;
  monthlyRevertCount: number;
}

let backendAvailable = true;

function getConfiguredApiBase(): string {
  return (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
}

export function isEmbeddedShopify(): boolean {
  return typeof window !== 'undefined' && typeof window.shopify?.idToken === 'function';
}

function canUseBackend(): boolean {
  if (getConfiguredApiBase()) return true;
  if (import.meta.env.VITE_SANDBOX_ONLY === 'true') return false;
  if (typeof window === 'undefined') return false;
  if (isEmbeddedShopify()) return true;
  const { protocol, hostname } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  return (
    hostname !== 'github.io' &&
    !hostname.endsWith('.github.io') &&
    hostname !== 'inkbevel.com' &&
    hostname !== 'www.inkbevel.com'
  );
}

function shouldUseBackend(): boolean {
  return canUseBackend() && (isEmbeddedShopify() || backendAvailable);
}

async function apiFetch(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const headers = new Headers(init.headers);
  if (isEmbeddedShopify()) {
    const token = await window.shopify!.idToken!();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(`${getConfiguredApiBase()}${path}`, { ...init, headers });
  if (
    res.status === 401 &&
    !retried &&
    res.headers.get('X-Shopify-Retry-Invalid-Session-Request') === '1' &&
    isEmbeddedShopify()
  ) {
    return apiFetch(path, init, true);
  }
  return res;
}

async function readApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; missingScope?: string };
  return new ApiError(body.error || `Request failed (${res.status})`, res.status, body.missingScope);
}

function normalizeJob(job: PriceJob): PriceJob {
  const snapshots = Array.isArray(job.snapshots) ? job.snapshots : [];
  return {
    ...job,
    hasSnapshot: job.hasSnapshot ?? snapshots.length > 0,
    snapshotCount: job.snapshotCount ?? (snapshots.length > 0 ? snapshots.length : job.affectedCount),
    snapshots,
  };
}

function getShopParam(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('shop') || 'demo-sandbox.myshopify.com';
}

function hydrateSandboxImages(variants: ProductVariant[]): ProductVariant[] {
  if (variants.every((v) => v.imageUrl)) return variants;
  const fresh = createSandboxCatalog();
  const byId = new Map(fresh.map((v) => [v.id, v.imageUrl ?? null]));
  const byProduct = new Map(fresh.map((v) => [v.productId, v.imageUrl ?? null]));
  return variants.map((v) =>
    v.imageUrl
      ? v
      : { ...v, imageUrl: byId.get(v.id) ?? byProduct.get(v.productId) ?? null },
  );
}

function loadSandbox(): SandboxState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SandboxState;
      const variants = hydrateSandboxImages(parsed.variants ?? createSandboxCatalog());
      return {
        ...parsed,
        variants,
        jobs: (parsed.jobs ?? []).map(normalizeJob),
        markets: parsed.markets ?? createSeedMarkets(),
        discounts: parsed.discounts ?? createSeedDiscounts(),
        omnibusLedger: parsed.omnibusLedger ?? createSeedOmnibusLedger(variants, getShopParam(), 'USD'),
        marginDriftConfig: parsed.marginDriftConfig ?? createSeedMarginDriftConfig(),
        marginDriftAlerts: parsed.marginDriftAlerts ?? createSeedMarginDriftAlerts(variants),
        plan: parsed.plan ?? getPlanParam() ?? 'free',
        monthlyRevertCount: parsed.monthlyRevertCount ?? 0,
        revertUsageMonth: parsed.revertUsageMonth ?? null,
      };
    }
  } catch {
    // ignore corrupted local storage and re-seed cleanly
  }
  const initialVariants = createSandboxCatalog();
  const initial: SandboxState = {
    variants: initialVariants,
    jobs: createSeedJobs(initialVariants),
    schedules: createSeedSchedules(),
    markets: createSeedMarkets(),
    discounts: createSeedDiscounts(),
    omnibusLedger: createSeedOmnibusLedger(initialVariants, getShopParam(), 'USD'),
    marginDriftConfig: createSeedMarginDriftConfig(),
    marginDriftAlerts: createSeedMarginDriftAlerts(initialVariants),
    plan: getPlanParam() ?? 'free',
    monthlyRevertCount: 0,
    revertUsageMonth: null,
  };
  saveSandbox(initial);
  return initial;
}

function recordSandboxOmnibusObservations(
  sb: SandboxState,
  observations: Array<{
    variantId: string;
    productId: string;
    title: string;
    variantTitle: string;
    sku: string;
    price: number;
    compareAtPrice: number | null;
    currency: string;
    recordedAt: string;
    source: OmnibusObservationSource;
  }>,
  shop = getShopParam(),
): void {
  if (observations.length === 0) return;
  const nowMs = Date.now();
  const current = sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, 'USD', nowMs);
  const byKey = new Map<string, OmnibusLedgerRecord>(
    current.map((r) => [omnibusRecordKey(r.variantId, r.currency), r]),
  );
  for (const obs of observations) {
    const key = omnibusRecordKey(obs.variantId, obs.currency);
    byKey.set(key, mergeOmnibusObservation(shop, byKey.get(key), obs, nowMs));
  }
  sb.omnibusLedger = Array.from(byKey.values());
}

function emptyOmnibusLedger(currency = 'USD'): OmnibusLedgerResponse {
  return {
    currency,
    lastBaselineAt: null,
    summary: {
      totalTracked: 0,
      compliantCount: 0,
      violationCount: 0,
      noSaleCount: 0,
      insufficientHistoryCount: 0,
    },
    records: [],
  };
}

function saveSandbox(state: SandboxState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage quota ignored in private mode
  }
}

type WorkspaceScope =
  | 'products'
  | 'jobs'
  | 'schedules'
  | 'markets'
  | 'discounts'
  | 'omnibus'
  | 'billing'
  | 'drift';

async function refreshWorkspace(
  current: WorkspaceSnapshot | null | undefined,
  scopes: readonly WorkspaceScope[],
): Promise<WorkspaceSnapshot> {
  if (!current || !shouldUseBackend()) {
    return loadWorkspace();
  }
  const shop = encodeURIComponent(getShopParam());
  const scopeSet = new Set<WorkspaceScope>(scopes);
  const next: WorkspaceSnapshot = { ...current };

  const tasks: Promise<void>[] = [];
  if (scopeSet.has('products')) {
    tasks.push(
      apiFetch(`/api/products?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as {
          shop?: string;
          currencyCode?: string;
          variants: ProductVariant[];
          connected: boolean;
        };
        next.mode = data.connected ? 'live' : 'sandbox';
        next.shop = data.shop || next.shop;
        next.currencyCode = data.currencyCode || next.currencyCode;
        next.variants = data.variants;
      }),
    );
  }
  if (scopeSet.has('jobs')) {
    tasks.push(
      apiFetch(`/api/jobs?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as { jobs: PriceJob[] };
        next.jobs = data.jobs.map(normalizeJob);
      }),
    );
  }
  if (scopeSet.has('schedules')) {
    tasks.push(
      apiFetch(`/api/schedules?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as { schedules: ScheduledSale[] };
        next.schedules = data.schedules;
      }),
    );
  }
  if (scopeSet.has('markets')) {
    tasks.push(
      apiFetch(`/api/markets?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as { markets: MarketCatalogInfo[] };
        next.markets = data.markets;
      }),
    );
  }
  if (scopeSet.has('discounts')) {
    tasks.push(
      apiFetch(`/api/discounts?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as { discounts: AutoDiscount[] };
        next.discounts = data.discounts;
      }),
    );
  }
  if (scopeSet.has('omnibus')) {
    tasks.push(
      apiFetch(`/api/omnibus/ledger?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        next.omnibusLedger = (await res.json()) as OmnibusLedgerResponse;
      }),
    );
  }
  if (scopeSet.has('billing')) {
    tasks.push(
      apiFetch(`/api/billing/status?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        const data = (await res.json()) as {
          plan: PlanKey;
          subscription?: ActiveSubscriptionInfo | null;
          limits: PlanLimits;
          monthlyVariantCount: number;
          monthlyRevertCount?: number;
        };
        next.plan = data.plan;
        next.subscription = data.subscription ?? null;
        next.limits = data.limits;
        next.monthlyVariantCount = data.monthlyVariantCount;
        next.monthlyRevertCount = data.monthlyRevertCount ?? 0;
      }),
    );
  }
  if (scopeSet.has('drift')) {
    tasks.push(
      apiFetch(`/api/margin-drift/status?shop=${shop}`).then(async (res) => {
        if (!res.ok) throw await readApiError(res);
        next.marginDrift = (await res.json()) as MarginDriftStatus;
      }),
    );
  }

  await Promise.all(tasks);
  return next;
}

function buildSandboxSubscription(
  plan: PlanKey,
  interval?: BillingInterval | null,
): ActiveSubscriptionInfo | null {
  if (plan === 'free') return null;
  return {
    id: `sandbox_${plan}`,
    name: sandboxLimitsForPlan(plan).name,
    status: 'ACTIVE',
    interval: interval ?? 'ANNUAL',
    currentPeriodEnd: null,
  };
}

function buildSandboxWorkspace(shop: string): WorkspaceSnapshot {
  const sb = loadSandbox();
  const plan = sb.plan ?? getPlanParam() ?? 'free';
  const month = currentUsageMonth();
  const monthlyRevertCount =
    sb.revertUsageMonth === month ? (sb.monthlyRevertCount ?? 0) : 0;
  const ledgerRecords = sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, 'USD');
  return {
    mode: 'sandbox',
    shop,
    currencyCode: 'USD',
    variants: sb.variants,
    jobs: sb.jobs,
    schedules: sb.schedules,
    markets: sb.markets ?? createSeedMarkets(),
    discounts: sb.discounts ?? createSeedDiscounts(),
    omnibusLedger: buildOmnibusLedgerResponse(ledgerRecords, 'USD'),
    marginDrift: buildMarginDriftStatus(
      sb.marginDriftConfig ?? createSeedMarginDriftConfig(),
      sb.marginDriftAlerts ?? createSeedMarginDriftAlerts(sb.variants),
    ),
    plan,
    subscription: buildSandboxSubscription(plan, sb.billingInterval),
    limits: sandboxLimitsForPlan(plan),
    monthlyVariantCount: 0,
    monthlyRevertCount,
  };
}

export function loadInitialSandboxWorkspace(): WorkspaceSnapshot | null {
  if (typeof window === 'undefined' || canUseBackend()) return null;
  return buildSandboxWorkspace(getShopParam());
}

export function getBillingReturnParams(): { plan: string | null; chargeId: string | null } {
  if (typeof window === 'undefined') return { plan: null, chargeId: null };
  const params = new URLSearchParams(window.location.search);
  return {
    plan: params.get('plan')?.trim() || null,
    chargeId: params.get('charge_id')?.trim() || null,
  };
}

export async function loadWorkspace(options?: {
  refreshBilling?: boolean;
}): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  const billingReturn = getBillingReturnParams();
  const forceBillingRefresh =
    options?.refreshBilling ?? Boolean(billingReturn.plan || billingReturn.chargeId);
  const billingRefreshQuery = forceBillingRefresh ? '&refresh=1' : '';

  if (canUseBackend()) {
    try {
      const [prodRes, jobsRes, schedRes, marketsRes, discountsRes, omnibusRes, billingRes, driftRes] =
        await Promise.all([
          apiFetch(`/api/products?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/jobs?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/schedules?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/markets?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/discounts?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/omnibus/ledger?shop=${encodeURIComponent(shop)}`),
          apiFetch(`/api/billing/status?shop=${encodeURIComponent(shop)}${billingRefreshQuery}`),
          apiFetch(`/api/margin-drift/status?shop=${encodeURIComponent(shop)}`),
        ]);
      const isJson = (prodRes.headers.get('content-type') ?? '').includes('application/json');
      if (prodRes.ok && jobsRes.ok && schedRes.ok && isJson) {
        backendAvailable = true;
        const prodData = (await prodRes.json()) as {
          shop?: string;
          currencyCode?: string;
          variants: ProductVariant[];
          connected: boolean;
        };
        const jobsData = (await jobsRes.json()) as { jobs: PriceJob[] };
        const schedData = (await schedRes.json()) as { schedules: ScheduledSale[] };
        const marketsData = marketsRes.ok
          ? ((await marketsRes.json()) as { markets: MarketCatalogInfo[] })
          : { markets: [] };
        const discountsData = discountsRes.ok
          ? ((await discountsRes.json()) as { discounts: AutoDiscount[] })
          : { discounts: [] };
        const omnibusData = omnibusRes.ok
          ? ((await omnibusRes.json()) as OmnibusLedgerResponse)
          : emptyOmnibusLedger(prodData.currencyCode || 'USD');
        const billingData = billingRes.ok
          ? ((await billingRes.json()) as {
              plan: PlanKey;
              subscription?: ActiveSubscriptionInfo | null;
              limits: PlanLimits;
              monthlyVariantCount: number;
              monthlyRevertCount?: number;
            })
          : {
              plan: 'free' as const,
              subscription: null,
              limits: DEFAULT_FREE_LIMITS,
              monthlyVariantCount: 0,
              monthlyRevertCount: 0,
            };

        const driftData: MarginDriftStatus = driftRes.ok
          ? ((await driftRes.json()) as MarginDriftStatus)
          : buildMarginDriftStatus(
              {
                enabled: false,
                minMarginPct: 20,
                feePct: 2.9,
                fixedFee: 0.3,
                shippingCost: 0,
                cadenceHours: 24,
                webhookUrl: null,
                lastCheckedAt: null,
                lastAlertAt: null,
              },
              [],
            );

        return {
          mode: prodData.connected ? 'live' : 'sandbox',
          shop: prodData.shop || shop,
          currencyCode: prodData.currencyCode || 'USD',
          variants: prodData.variants,
          jobs: jobsData.jobs.map(normalizeJob),
          schedules: schedData.schedules,
          markets: marketsData.markets,
          discounts: discountsData.discounts,
          omnibusLedger: omnibusData,
          marginDrift: driftData,
          plan: billingData.plan,
          subscription: billingData.subscription ?? null,
          limits: billingData.limits,
          monthlyVariantCount: billingData.monthlyVariantCount,
          monthlyRevertCount: billingData.monthlyRevertCount ?? 0,
        };
      }
      if (isEmbeddedShopify()) {
        throw await readApiError(prodRes);
      }
      backendAvailable = false;
    } catch (err) {
      if (isEmbeddedShopify()) throw err;
      backendAvailable = false;
    }
  }

  return buildSandboxWorkspace(shop);
}

export async function fetchJobDetail(
  jobId: string,
  opts: number | { limit?: number; offset?: number; all?: boolean } = 50,
): Promise<PriceJob | null> {
  const shop = getShopParam();
  const all = typeof opts === 'object' && Boolean(opts.all);
  const limit = typeof opts === 'number' ? opts : (opts.limit ?? 50);
  const offset = typeof opts === 'object' && typeof opts.offset === 'number' && opts.offset > 0
    ? Math.floor(opts.offset)
    : 0;

  if (shouldUseBackend()) {
    const query = all
      ? 'all=1'
      : offset > 0
        ? `limit=${limit}&offset=${offset}`
        : `limit=${limit}`;
    const res = await apiFetch(
      `/api/jobs/${encodeURIComponent(jobId)}?shop=${encodeURIComponent(shop)}&${query}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as { job: PriceJob };
    return normalizeJob(data.job);
  }

  const sb = loadSandbox();
  const job = sb.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  const normalized = normalizeJob(job);
  return all
    ? normalized
    : { ...normalized, snapshots: normalized.snapshots.slice(offset, offset + limit) };
}

export function switchSandboxPlan(
  plan: PlanKey,
  interval?: BillingInterval,
): WorkspaceSnapshot {
  const sb = loadSandbox();
  sb.plan = plan;
  sb.billingInterval = plan === 'free' ? null : (interval ?? sb.billingInterval ?? 'ANNUAL');
  saveSandbox(sb);
  const month = currentUsageMonth();
  const monthlyRevertCount =
    sb.revertUsageMonth === month ? (sb.monthlyRevertCount ?? 0) : 0;
  const shop = getShopParam();
  const ledgerRecords = sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, 'USD');
  return {
    mode: 'sandbox',
    shop,
    currencyCode: 'USD',
    variants: sb.variants,
    jobs: sb.jobs,
    schedules: sb.schedules,
    markets: sb.markets ?? createSeedMarkets(),
    discounts: sb.discounts ?? createSeedDiscounts(),
    omnibusLedger: buildOmnibusLedgerResponse(ledgerRecords, 'USD'),
    marginDrift: buildMarginDriftStatus(
      sb.marginDriftConfig ?? createSeedMarginDriftConfig(),
      sb.marginDriftAlerts ?? createSeedMarginDriftAlerts(sb.variants),
    ),
    plan,
    subscription: buildSandboxSubscription(plan, sb.billingInterval),
    limits: sandboxLimitsForPlan(plan),
    monthlyVariantCount: 0,
    monthlyRevertCount,
  };
}

export function resetSandboxState(): WorkspaceSnapshot {
  const shop = getShopParam();
  const freshVariants = createSandboxCatalog();
  const freshLedger = createSeedOmnibusLedger(freshVariants, shop, 'USD');
  const fresh: SandboxState = {
    variants: freshVariants,
    jobs: createSeedJobs(freshVariants),
    schedules: createSeedSchedules(),
    markets: createSeedMarkets(),
    discounts: createSeedDiscounts(),
    omnibusLedger: freshLedger,
    marginDriftConfig: createSeedMarginDriftConfig(),
    marginDriftAlerts: createSeedMarginDriftAlerts(freshVariants),
    plan: 'free',
    billingInterval: null,
    monthlyRevertCount: 0,
    revertUsageMonth: null,
  };
  saveSandbox(fresh);
  return {
    mode: 'sandbox',
    shop,
    currencyCode: 'USD',
    variants: fresh.variants,
    jobs: fresh.jobs,
    schedules: fresh.schedules,
    markets: fresh.markets ?? [],
    discounts: fresh.discounts ?? [],
    omnibusLedger: buildOmnibusLedgerResponse(freshLedger, 'USD'),
    marginDrift: buildMarginDriftStatus(
      fresh.marginDriftConfig!,
      fresh.marginDriftAlerts ?? [],
    ),
    plan: 'free',
    subscription: null,
    limits: sandboxLimitsForPlan('free'),
    monthlyVariantCount: 0,
    monthlyRevertCount: 0,
  };
}

function sanitizeFilterConfig(filter?: FilterSpec): Partial<FilterSpec> | undefined {
  if (!filter) return undefined;
  const out: Partial<FilterSpec> = {};
  if (filter.search) out.search = filter.search;
  const activeCollections = getFilterCollections(filter);
  if (activeCollections.length > 0) {
    out.collections = activeCollections;
    if (activeCollections.length === 1) out.collection = activeCollections[0];
  }
  if (filter.vendor) out.vendor = filter.vendor;
  if (filter.productType) out.productType = filter.productType;
  if (filter.status) out.status = filter.status;
  if (filter.tag) out.tag = filter.tag;
  if (filter.tags.length > 0) out.tags = [...filter.tags];
  if (filter.tagMatchMode !== 'any') out.tagMatchMode = filter.tagMatchMode;
  if (filter.excludeTag) out.excludeTag = filter.excludeTag;
  if (filter.minPrice) out.minPrice = filter.minPrice;
  if (filter.maxPrice) out.maxPrice = filter.maxPrice;
  if (filter.minInventory) out.minInventory = filter.minInventory;
  if (filter.maxInventory) out.maxInventory = filter.maxInventory;
  if (filter.minMarginPct) out.minMarginPct = filter.minMarginPct;
  if (filter.maxMarginPct) out.maxMarginPct = filter.maxMarginPct;
  if (filter.hasCompareAt) out.hasCompareAt = filter.hasCompareAt;
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function fetchProductHistory(options: {
  productId?: string;
  q?: string;
  limit?: number;
} = {}): Promise<{ entries: ProductHistoryEntry[]; scannedJobs: number; truncated: boolean }> {
  const shop = getShopParam();
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 60)), 100);

  if (shouldUseBackend()) {
    const params = new URLSearchParams({ shop, limit: String(limit) });
    if (options.productId) params.set('productId', options.productId);
    if (options.q) params.set('q', options.q);
    const res = await apiFetch(`/api/jobs/product-history?${params.toString()}`);
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as {
      entries: ProductHistoryEntry[];
      scannedJobs: number;
      truncated: boolean;
    };
  }

  const sb = loadSandbox();
  const productIdFilter = options.productId?.trim() || '';
  const query = options.q?.trim().toLowerCase() || '';
  const jobs = sb.jobs.filter((j) => j.hasSnapshot && j.snapshots.length > 0).slice(0, 25);
  const entries: ProductHistoryEntry[] = [];
  let truncated = false;

  for (const job of jobs) {
    for (const s of job.snapshots) {
      if (productIdFilter && s.productId !== productIdFilter) continue;
      if (query) {
        const hay = `${s.productTitle} ${s.variantTitle} ${s.productId} ${s.variantId} ${job.title}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      entries.push({
        jobId: job.id,
        jobTitle: job.title,
        jobKind: job.kind,
        jobStatus: job.status,
        ruleSummary: job.ruleSummary,
        createdAt: job.createdAt,
        revertedAt: job.revertedAt,
        currencyCode: job.marketMeta?.currencyCode,
        hasConfig: Boolean(job.config),
        ...(job.config ? { config: job.config } : {}),
        productId: s.productId,
        variantId: s.variantId,
        productTitle: s.productTitle,
        variantTitle: s.variantTitle,
        prevPrice: s.prevPrice,
        newPrice: s.newPrice,
        prevCompareAt: s.prevCompareAt,
        newCompareAt: s.newCompareAt,
        prevCost: s.prevCost,
        newCost: s.newCost,
        prevTags: s.prevTags,
        newTags: s.newTags,
        ...(s.guardrail ? { guardrail: s.guardrail } : {}),
        ...(s.prevTitle !== undefined ? { prevTitle: s.prevTitle } : {}),
        ...(s.newTitle !== undefined ? { newTitle: s.newTitle } : {}),
        ...(s.prevStatus !== undefined ? { prevStatus: s.prevStatus } : {}),
        ...(s.newStatus !== undefined ? { newStatus: s.newStatus } : {}),
        ...(s.prevVendor !== undefined ? { prevVendor: s.prevVendor } : {}),
        ...(s.newVendor !== undefined ? { newVendor: s.newVendor } : {}),
        ...(s.prevProductType !== undefined ? { prevProductType: s.prevProductType } : {}),
        ...(s.newProductType !== undefined ? { newProductType: s.newProductType } : {}),
        ...(s.locationName !== undefined ? { locationName: s.locationName } : {}),
        ...(s.prevInventory !== undefined ? { prevInventory: s.prevInventory } : {}),
        ...(s.newInventory !== undefined ? { newInventory: s.newInventory } : {}),
      });
      if (entries.length >= limit) {
        truncated = true;
        return { entries, scannedJobs: jobs.length, truncated };
      }
    }
  }

  return { entries, scannedJobs: jobs.length, truncated };
}

export async function runBulkPriceEdit(
  params: {
    title: string;
    targets: ProductVariant[];
    rule: PriceRule;
    configFilter?: FilterSpec;
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/jobs/price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        configFilter: params.configFilter,
        rule: params.rule,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['products', 'jobs', 'omnibus', 'billing']);
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const sandboxDiscounts = params.rule.includeDiscountStacking
    ? getSandboxStoreDiscounts(sb, currencyCode)
    : [];
  const snapshots = params.targets.map((v) => {
    const baseDiff = computePriceChange(v, params.rule, currencyCode);
    if (
      !params.rule.includeDiscountStacking ||
      !params.rule.marginFloorPct ||
      params.rule.marginFloorPct <= 0 ||
      baseDiff.newCost === null
    ) {
      return baseDiff;
    }
    const audit = evaluateVariantWithDiscounts(
      v,
      sandboxDiscounts,
      {
        feePct: params.rule.paymentFeePct ?? 0,
        fixedFee: (params.rule.paymentFeeFixed ?? 0) + (params.rule.shippingCost ?? 0),
        shippingCost: 0,
        minMarginPct: params.rule.marginFloorPct,
        includeScheduled: false,
        rounding: 'none',
      },
      currencyCode,
      undefined,
      baseDiff.unclampedPrice ?? baseDiff.newPrice,
      baseDiff.newCost,
    );
    const unclamped = baseDiff.unclampedPrice ?? baseDiff.newPrice;
    if (audit.recommendedSafePrice === null) {
      return {
        ...baseDiff,
        newPrice: v.price,
        newCompareAt: v.compareAtPrice,
        newCost: v.unitCost,
        guardrail: 'skipped' as const,
      };
    }
    if (unclamped >= audit.recommendedSafePrice - 1e-6) {
      return baseDiff;
    }
    if (params.rule.marginFloorMode === 'skip') {
      return {
        ...baseDiff,
        newPrice: v.price,
        newCompareAt: v.compareAtPrice,
        newCost: v.unitCost,
        guardrail: 'skipped' as const,
      };
    }
    const clampedPrice = clampToCharmFloor(
      audit.recommendedSafePrice,
      params.rule.rounding,
      currencyCode,
    );
    const newCompareAt = normalizeCompareAt(
      params.rule.compareAtMode === 'move_current'
        ? v.price > clampedPrice
          ? v.price
          : v.compareAtPrice
        : params.rule.compareAtMode === 'clear'
          ? null
          : params.rule.compareAtMode === 'add_pct'
            ? clampToCharmFloor(
                clampedPrice * (1 + (params.rule.compareAtPct ?? 25) / 100),
                params.rule.rounding,
                currencyCode,
              )
            : v.compareAtPrice,
      clampedPrice,
      params.rule.compareAtMode,
      params.rule.rounding,
      currencyCode,
    );
    return {
      ...baseDiff,
      newPrice: clampedPrice,
      newCompareAt,
      guardrail: 'clamped' as const,
    };
  });
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  const skuById = new Map(params.targets.map((v) => [v.id, v.sku]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost } : v;
  });
  const savedFilter = sanitizeFilterConfig(params.configFilter);
  const config: JobRuleConfig = {
    ...(savedFilter ? { filter: savedFilter } : {}),
    rule: { ...params.rule },
  };
  const nowIso = new Date().toISOString();
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'price',
    title: params.title || 'Bulk Price Update',
    ruleSummary: summarizePriceRule(params.rule, currencyCode, detectUiLocale()),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: nowIso,
    revertedAt: null,
    config,
    snapshots,
  };
  sb.jobs.unshift(job);
  recordSandboxOmnibusObservations(
    sb,
    snapshots
      .filter((s) => s.guardrail !== 'skipped')
      .map((s) => ({
        variantId: s.variantId,
        productId: s.productId,
        title: s.productTitle,
        variantTitle: s.variantTitle,
        sku: skuById.get(s.variantId) ?? '',
        price: s.newPrice,
        compareAtPrice: s.newCompareAt,
        currency: currencyCode,
        recordedAt: nowIso,
        source: 'bulk_edit' as const,
      })),
    shop,
  );
  saveSandbox(sb);
  return loadWorkspace();
}

export async function runBulkTagEdit(
  params: {
    title: string;
    targets: ProductVariant[];
    rule: TagRule;
    configFilter?: FilterSpec;
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const tags = params.rule.tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await apiFetch('/api/jobs/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        configFilter: params.configFilter,
        rule: {
          op: params.rule.op,
          tags,
          replaceFrom: params.rule.replaceFrom,
          replaceTo: params.rule.replaceTo,
        },
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['products', 'jobs', 'billing']);
  }

  const sb = loadSandbox();
  const snapshots = params.targets.map((v) => computeTagChange(v, params.rule));
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s ? { ...v, tags: s.newTags } : v;
  });
  const savedFilter = sanitizeFilterConfig(params.configFilter);
  const config: JobRuleConfig = {
    ...(savedFilter ? { filter: savedFilter } : {}),
    tagRule: {
      op: params.rule.op,
      tags: params.rule.tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      tagsInput: params.rule.tagsInput,
      replaceFrom: params.rule.replaceFrom,
      replaceTo: params.rule.replaceTo,
    },
  };
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'tags',
    title: params.title || 'Bulk Tag Update',
    ruleSummary: summarizeTagRule(params.rule, detectUiLocale()),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    config,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function revertHistoryJob(
  jobId: string,
  current?: WorkspaceSnapshot | null,
  options?: { skipMonthlyQuota?: boolean },
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/jobs/${encodeURIComponent(jobId)}/revert?shop=${encodeURIComponent(shop)}`,
      { method: 'POST' },
    );
    if (!res.ok) throw await readApiError(res);
    const targetKind = current?.jobs.find((j) => j.id === jobId)?.kind;
    const scopes: WorkspaceScope[] =
      targetKind === 'market_price'
        ? ['markets', 'jobs', 'omnibus', 'billing']
        : targetKind
          ? ['products', 'jobs', 'omnibus', 'billing']
          : ['products', 'markets', 'jobs', 'omnibus', 'billing'];
    return refreshWorkspace(current, scopes);
  }

  const sb = loadSandbox();
  const job = sb.jobs.find((j) => j.id === jobId);
  if (job && job.status === 'applied' && job.hasSnapshot) {
    const plan = sb.plan ?? getPlanParam() ?? 'free';
    const limits = sandboxLimitsForPlan(plan);
    const month = currentUsageMonth();
    const prevReverts = sb.revertUsageMonth === month ? (sb.monthlyRevertCount ?? 0) : 0;
    if (!options?.skipMonthlyQuota && limits.maxMonthlyReverts !== null && prevReverts >= limits.maxMonthlyReverts) {
      throw new ApiError(
        `Monthly free rollback used (${prevReverts}/${limits.maxMonthlyReverts}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks & 30-day retention.`,
        402,
      );
    }

    if (job.kind === 'market_price' && job.marketMeta) {
      const markets = sb.markets ?? createSeedMarkets();
      sb.markets = markets.map((m) => {
        if (m.priceListId !== job.marketMeta!.priceListId) return m;
        const nextFixed = { ...m.fixedPrices };
        for (const s of job.snapshots) {
          if (s.prevMarketFixed) {
            nextFixed[s.variantId] = {
              variantId: s.variantId,
              price: s.prevPrice,
              compareAtPrice: s.prevCompareAt,
              originType: 'FIXED',
            };
          } else {
            delete nextFixed[s.variantId];
          }
        }
        return { ...m, fixedPrices: nextFixed };
      });
    } else if (job.kind === 'catalog') {
      const byProductId = new Map<string, (typeof job.snapshots)[number]>();
      for (const s of job.snapshots) {
        if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
      }
      sb.variants = sb.variants.map((v) => {
        const s = byProductId.get(v.productId);
        if (!s) return v;
        return {
          ...v,
          productTitle: s.prevTitle ?? v.productTitle,
          status: s.prevStatus ?? v.status,
          vendor: s.prevVendor ?? v.vendor,
          productType: s.prevProductType ?? v.productType,
        };
      });
    } else if (job.kind === 'inventory') {
      const byId = new Map(job.snapshots.map((s) => [s.variantId, s]));
      sb.variants = sb.variants.map((v) => {
        const s = byId.get(v.id);
        return s && s.prevInventory !== undefined
          ? { ...v, inventoryQuantity: s.prevInventory }
          : v;
      });
    } else if (job.kind === 'csv_import') {
      const byId = new Map(job.snapshots.map((s) => [s.variantId, s]));
      const byProductId = new Map<string, (typeof job.snapshots)[number]>();
      for (const s of job.snapshots) {
        if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
      }
      sb.variants = sb.variants.map((v) => {
        const s = byId.get(v.id);
        const p = byProductId.get(v.productId);
        if (!s && !p) return v;
        return {
          ...v,
          ...(s
            ? { price: s.prevPrice, compareAtPrice: s.prevCompareAt, unitCost: s.prevCost }
            : {}),
          ...(p?.prevTitle !== undefined ? { productTitle: p.prevTitle } : {}),
          ...(p?.prevStatus !== undefined ? { status: p.prevStatus } : {}),
          ...(p ? { tags: p.prevTags } : {}),
        };
      });
    } else {
      const byId = new Map(job.snapshots.map((s) => [s.variantId, s]));
      sb.variants = sb.variants.map((v) => {
        const s = byId.get(v.id);
        if (!s) return v;
        return job.kind === 'tags'
          ? { ...v, tags: s.prevTags }
          : { ...v, price: s.prevPrice, compareAtPrice: s.prevCompareAt, unitCost: s.prevCost };
      });
    }
    job.status = 'reverted';
    job.revertedAt = new Date().toISOString();
    if (job.kind !== 'tags' && job.snapshots.length > 0) {
      const skuById = new Map(sb.variants.map((v) => [v.id, v.sku]));
      const revertCurrency = job.marketMeta?.currencyCode || current?.currencyCode || 'USD';
      recordSandboxOmnibusObservations(
        sb,
        job.snapshots.map((s) => ({
          variantId: s.variantId,
          productId: s.productId,
          title: s.productTitle,
          variantTitle: s.variantTitle,
          sku: skuById.get(s.variantId) ?? '',
          price: s.prevPrice,
          compareAtPrice: s.prevCompareAt,
          currency: revertCurrency,
          recordedAt: job.revertedAt!,
          source: 'revert' as const,
        })),
        shop,
      );
    }
    if (!options?.skipMonthlyQuota) {
      sb.revertUsageMonth = month;
      sb.monthlyRevertCount = prevReverts + 1;
    }
    saveSandbox(sb);
  }
  return loadWorkspace();
}

export async function runMarketPriceEdit(
  params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/jobs/market-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        priceListId: params.priceListId,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['markets', 'jobs', 'billing']);
  }

  const sb = loadSandbox();
  const markets = sb.markets ?? createSeedMarkets();
  const market = markets.find((m) => m.priceListId === params.priceListId);
  if (!market) throw new Error('Selected market price list was not found');

  const storeCurrency = current?.currencyCode || 'USD';
  const rawSnapshots = params.targets.map((v) =>
    computeMarketPriceSnapshot(v, market, params.rule, storeCurrency),
  );
  const snapshots =
    params.rule.mode === 'reset'
      ? rawSnapshots
      : rawSnapshots.filter((s) => !(s.fxUnavailable && s.guardrail === 'skipped'));
  if (params.rule.mode !== 'reset' && rawSnapshots.length > 0 && snapshots.length === 0) {
    throw new Error(
      `No existing ${market.currencyCode} market prices available for relative adjustment. Use "Set fixed price (${market.currencyCode})" instead.`,
    );
  }
  sb.markets = markets.map((m) => {
    if (m.priceListId !== market.priceListId) return m;
    const nextFixed = { ...m.fixedPrices };
    for (const s of snapshots) {
      if (params.rule.mode === 'reset') {
        delete nextFixed[s.variantId];
      } else {
        nextFixed[s.variantId] = {
          variantId: s.variantId,
          price: s.newPrice,
          compareAtPrice: s.newCompareAt,
          originType: 'FIXED',
        };
      }
    }
    return { ...m, fixedPrices: nextFixed };
  });

  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'market_price',
    title: params.title || 'Market Price Update',
    ruleSummary: summarizeMarketPriceRule(params.rule, market.title, market.currencyCode, detectUiLocale()),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    marketMeta: {
      priceListId: market.priceListId,
      marketTitle: market.title,
      currencyCode: market.currencyCode,
    },
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function runMarketsMarginLock(
  params: {
    input: MarketsMarginLockInput;
    targets: ProductVariant[];
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  const payload: MarketsMarginLockInput = {
    ...params.input,
    filter: {
      ...(params.input.filter ?? {}),
      variantIds: params.targets.map((v) => v.id),
    },
  };

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/markets/margin-lock/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...payload }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['markets', 'jobs', 'billing']);
  }

  const sb = loadSandbox();
  const markets = sb.markets ?? createSeedMarkets();
  const market = markets.find(
    (m) => m.priceListId === payload.priceListId || m.id === payload.marketId,
  );
  if (!market) throw new Error('Selected market price list was not found');

  const storeCurrency = current?.currencyCode || 'USD';
  const preview = computeMarketsMarginLockPreview(params.targets, payload, market, storeCurrency);
  if (preview.error) throw new ApiError(preview.error, 400);

  const lockable = preview.items.filter((item) => !item.missingCost && item.lockedPrice !== null);
  if (lockable.length === 0) {
    throw new ApiError('No matching variants with unit cost (COGS) were found.', 400);
  }

  const variantById = new Map(params.targets.map((v) => [v.id, v]));
  const snapshots = lockable.map((item) => {
    const v = variantById.get(item.variantId)!;
    const existing = market.fixedPrices[v.id];
    const prevMarketFixed = existing?.originType === 'FIXED';
    const prevPrice = existing ? existing.price : (item.currentMarketPrice ?? 0);
    const prevCompareAt = existing ? existing.compareAtPrice : null;
    const newCompareAt =
      prevCompareAt !== null && prevCompareAt > item.lockedPrice! ? prevCompareAt : null;
    return {
      productId: v.productId,
      variantId: v.id,
      productTitle: v.productTitle,
      variantTitle: v.variantTitle,
      prevPrice,
      newPrice: item.lockedPrice!,
      prevCompareAt,
      newCompareAt,
      prevCost: v.unitCost,
      newCost: v.unitCost,
      prevTags: v.tags,
      newTags: v.tags,
      prevMarketFixed,
      newMarketFixed: true,
    };
  });

  sb.markets = markets.map((m) => {
    if (m.priceListId !== market.priceListId) return m;
    const nextFixed = { ...m.fixedPrices };
    for (const s of snapshots) {
      nextFixed[s.variantId] = {
        variantId: s.variantId,
        price: s.newPrice,
        compareAtPrice: s.newCompareAt,
        originType: 'FIXED',
      };
    }
    return { ...m, fixedPrices: nextFixed };
  });

  const taxLabel = payload.taxInclusive
    ? `VAT ${payload.vatPct}% incl.`
    : `VAT ${payload.vatPct}% excl.`;
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'market_price',
    title:
      payload.title?.trim() ||
      `${market.title} Margin Lock (>=${payload.targetNetMarginPct}%)`,
    ruleSummary: `${market.title} (${market.currencyCode}) · Margin Lock >=${payload.targetNetMarginPct}% · FX ${payload.fxRate} · ${taxLabel}${payload.rounding !== 'none' ? ` · ${payload.rounding}` : ''}`,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    marketMeta: {
      priceListId: market.priceListId,
      marketTitle: market.title,
      currencyCode: market.currencyCode,
    },
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function saveMarginDriftConfig(
  patch: Partial<MarginDriftConfig>,
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch(`/api/margin-drift/config?shop=${encodeURIComponent(shop)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as MarginDriftStatus;
    if (current) {
      return { ...current, marginDrift: data };
    }
    return loadWorkspace();
  }

  if (patch.webhookUrl) {
    const urlErr = validateClientWebhookUrl(patch.webhookUrl);
    if (urlErr) throw new ApiError(urlErr, 400);
  }
  const sb = loadSandbox();
  const base = sb.marginDriftConfig ?? createSeedMarginDriftConfig();
  sb.marginDriftConfig = {
    ...base,
    ...patch,
    webhookUrl:
      patch.webhookUrl === undefined
        ? base.webhookUrl
        : patch.webhookUrl?.trim() || null,
  };
  saveSandbox(sb);
  return loadWorkspace();
}

export async function runMarginDriftCheck(
  current?: WorkspaceSnapshot | null,
): Promise<{ workspace: WorkspaceSnapshot; alertTriggered: boolean }> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch(`/api/margin-drift/run?shop=${encodeURIComponent(shop)}`, {
      method: 'POST',
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as MarginDriftStatus & { alert: MarginDriftAlert | null };
    const workspace = current
      ? {
          ...current,
          marginDrift: {
            config: data.config,
            alerts: data.alerts,
            summary: data.summary,
          },
        }
      : await loadWorkspace();
    return { workspace, alertTriggered: Boolean(data.alert) };
  }

  const sb = loadSandbox();
  const config = sb.marginDriftConfig ?? createSeedMarginDriftConfig();
  const nowIso = new Date().toISOString();
  const scan = evaluateSandboxMarginDrift(sb.variants, config, nowIso);
  let alertTriggered = false;
  if (scan.lossCount > 0 || scan.belowFloorCount > 0) {
    alertTriggered = true;
    const alert: MarginDriftAlert = {
      id: `drift_${Math.random().toString(36).slice(2, 10)}`,
      checkedAt: scan.checkedAt,
      lossCount: scan.lossCount,
      belowFloorCount: scan.belowFloorCount,
      missingCostCount: scan.missingCostCount,
      worstUnitLoss: scan.worstUnitLoss,
      topRisks: scan.topRisks,
      webhookStatus: config.webhookUrl ? 'sent' : 'none',
      acknowledged: false,
    };
    sb.marginDriftAlerts = [alert, ...(sb.marginDriftAlerts ?? [])].slice(0, 50);
    sb.marginDriftConfig = { ...config, lastCheckedAt: nowIso, lastAlertAt: nowIso };
  } else {
    sb.marginDriftConfig = { ...config, lastCheckedAt: nowIso };
  }
  saveSandbox(sb);
  return { workspace: await loadWorkspace(), alertTriggered };
}

export async function acknowledgeMarginDriftAlert(
  alertId: string,
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/margin-drift/alerts/${encodeURIComponent(alertId)}/ack?shop=${encodeURIComponent(shop)}`,
      { method: 'POST' },
    );
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as MarginDriftStatus;
    if (current) {
      return {
        ...current,
        marginDrift: {
          config: data.config,
          alerts: data.alerts,
          summary: data.summary,
        },
      };
    }
    return loadWorkspace();
  }

  const sb = loadSandbox();
  sb.marginDriftAlerts = (sb.marginDriftAlerts ?? []).map((a) =>
    a.id === alertId ? { ...a, acknowledged: true } : a,
  );
  saveSandbox(sb);
  return loadWorkspace();
}

export async function createAutoDiscount(
  input: CreateAutoDiscountInput,
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/discounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...input }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['discounts']);
  }

  const sb = loadSandbox();
  const productIds =
    input.scope === 'all' ? [] : Array.from(new Set(input.productIds)).slice(0, 250);
  if (input.scope === 'products' && productIds.length === 0) {
    throw new Error('Select at least one product when discount scope is specific products');
  }
  const discount: AutoDiscount = {
    id: `gid://shopify/DiscountAutomaticNode/${Math.random().toString(36).slice(2, 10)}`,
    title: input.title.trim(),
    status: new Date(input.startsAt).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
    valueType: input.valueType,
    value: Number(input.value),
    scope: input.scope,
    productIds,
    productCount: productIds.length,
    startsAt: new Date(input.startsAt).toISOString(),
    endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
    combinesWith: input.combinesWith,
    summary: summarizeAutoDiscount(input, current?.currencyCode || 'USD', detectUiLocale()),
  };
  sb.discounts = [discount, ...(sb.discounts ?? createSeedDiscounts())];
  saveSandbox(sb);
  return loadWorkspace();
}

export function buildDiscountShareUrl(shop: string, code?: string | null): string | null {
  const cleanCode = code?.trim();
  if (!cleanCode) return null;
  const host = (shop || 'demo-sandbox.myshopify.com').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `https://${host}/discount/${encodeURIComponent(cleanCode)}`;
}

function summarizeClientDiscountDraft(
  draft: DiscountDraftInput,
  currencyCode = 'USD',
): string {
  const scopeText =
    draft.scope === 'all'
      ? 'all products'
      : draft.scope === 'collections'
        ? `${Array.from(new Set(draft.collections ?? [])).length} collection(s)`
        : `${Array.from(new Set(draft.productIds ?? [])).length} product(s)`;
  if (draft.type === 'bxgy') {
    const buyQty = Math.max(1, Math.round(Number(draft.buyQuantity ?? 1) || 1));
    const getQty = Math.max(1, Math.round(Number(draft.getQuantity ?? 1) || 1));
    const getPct = Math.max(0, Math.min(100, Number(draft.getDiscountPct ?? 100) || 100));
    const reward = getPct >= 100 ? 'free' : `${getPct}% off`;
    return `Buy ${buyQty}, get ${getQty} ${reward} on ${scopeText}`;
  }
  const code = (currencyCode || 'USD').toUpperCase();
  const formatted = formatMoneyAmount(draft.value, code);
  const amountLabel = code === 'USD' ? `$${formatted}` : `${formatted} ${code}`;
  const valueText =
    draft.valueType === 'percentage' ? `${draft.value}% off` : `${amountLabel} off each item`;
  return `${valueText} on ${scopeText}`;
}

export async function simulateDiscountDraft(
  draft: DiscountDraftInput,
  current?: WorkspaceSnapshot | null,
): Promise<DiscountSimulationResult> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/discounts/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...draft }),
    });
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as DiscountSimulationResult;
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const existingDiscounts = getSandboxStoreDiscounts(sb, currencyCode);
  return simulateClientDraftDiscount(sb.variants, existingDiscounts, draft, currencyCode);
}

export async function createStudioDiscount(
  draft: DiscountDraftInput,
  current?: WorkspaceSnapshot | null,
): Promise<{
  workspace: WorkspaceSnapshot;
  discount: AutoDiscount;
  shareUrl: string | null;
  simulation: DiscountSimulationResult | null;
}> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/discounts/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...draft }),
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as {
      discount: AutoDiscount;
      shareUrl?: string | null;
      simulation?: DiscountSimulationResult | null;
    };
    const workspace = await refreshWorkspace(current, ['discounts']);
    return {
      workspace,
      discount: data.discount,
      shareUrl: data.shareUrl ?? data.discount.shareUrl ?? null,
      simulation: data.simulation ?? null,
    };
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const method: DiscountDeliveryMethod =
    draft.type === 'code'
      ? 'code'
      : draft.type === 'automatic'
        ? 'automatic'
        : draft.method === 'automatic'
          ? 'automatic'
          : 'code';
  const cleanCode = method === 'code' ? (draft.code ?? '').trim().toUpperCase() : null;
  if (method === 'code' && (!cleanCode || cleanCode.length < 2)) {
    throw new Error('Enter a discount code with at least 2 characters');
  }
  const productIds =
    draft.scope === 'products' ? Array.from(new Set(draft.productIds ?? [])).slice(0, 250) : [];
  const collections =
    draft.scope === 'collections' ? Array.from(new Set(draft.collections ?? [])) : [];
  if (draft.scope === 'products' && productIds.length === 0) {
    throw new Error('Select at least one product when discount scope is specific products');
  }
  if (draft.scope === 'collections' && collections.length === 0) {
    throw new Error('Select at least one collection when discount scope is specific collections');
  }

  const existingStoreDiscounts = getSandboxStoreDiscounts(sb, currencyCode);
  const simulation = simulateClientDraftDiscount(
    sb.variants,
    existingStoreDiscounts,
    draft,
    currencyCode,
  );
  if (draft.blockIfLoss === true && simulation.lossMakingItemCount > 0) {
    const safeHint =
      draft.type !== 'bxgy' &&
      draft.valueType === 'amount' &&
      simulation.recommendedSafeMaxAmount !== null
        ? `Recommended safe maximum: ${formatMoneyAmount(simulation.recommendedSafeMaxAmount, currencyCode)} ${currencyCode}.`
        : simulation.recommendedSafeMaxPct !== null
          ? `Recommended safe maximum: ${simulation.recommendedSafeMaxPct}%.`
          : 'Lower the discount value or turn off stacking first.';
    throw new ApiError(
      `Blocked by margin safety guard: ${simulation.lossMakingItemCount} item(s) would sell at a loss after discount stacking. ${safeHint}`,
      422,
    );
  }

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
  const shareUrl = buildDiscountShareUrl(current?.shop || shop, cleanCode);
  const discount: AutoDiscount = {
    id: `${idPrefix}${Math.random().toString(36).slice(2, 10)}`,
    title: (draft.title ?? '').trim(),
    status: new Date(startsAtIso).getTime() > Date.now() ? 'SCHEDULED' : 'ACTIVE',
    valueType: draft.type === 'bxgy' ? 'bxgy' : draft.valueType,
    value: draft.type === 'bxgy' ? Number(draft.getDiscountPct ?? 100) : Number(draft.value),
    scope: draft.scope,
    productIds,
    productCount: productIds.length,
    collections,
    startsAt: startsAtIso,
    endsAt: endsAtIso,
    combinesWith,
    summary: summarizeClientDiscountDraft(draft, currencyCode),
    method,
    category: draft.type === 'bxgy' ? 'bxgy' : 'basic',
    code: cleanCode,
    shareUrl,
    ...(draft.type === 'bxgy'
      ? {
          buyQuantity: Math.max(1, Math.round(Number(draft.buyQuantity ?? 1))),
          getQuantity: Math.max(1, Math.round(Number(draft.getQuantity ?? 1))),
          getDiscountPct: Math.max(1, Math.min(100, Number(draft.getDiscountPct ?? 100))),
        }
      : {}),
  };

  sb.discounts = [discount, ...(sb.discounts ?? createSeedDiscounts())];
  saveSandbox(sb);
  const workspace = await loadWorkspace();
  return { workspace, discount, shareUrl, simulation };
}

export async function deactivateStudioDiscount(
  id: string,
  method?: DiscountDeliveryMethod,
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    const res = await apiFetch('/api/discounts/deactivate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, id, method }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['discounts']);
  }

  const sb = loadSandbox();
  const existing = sb.discounts ?? createSeedDiscounts();
  sb.discounts = existing.map((d) => (d.id === id ? { ...d, status: 'EXPIRED' as const } : d));
  saveSandbox(sb);
  return loadWorkspace();
}

export async function triggerAutoDiscountAction(
  id: string,
  action: 'activate' | 'deactivate' | 'delete',
  current?: WorkspaceSnapshot | null,
  method?: DiscountDeliveryMethod,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();

  if (shouldUseBackend()) {
    if (action === 'deactivate') {
      return deactivateStudioDiscount(id, method, current);
    }
    const res = await apiFetch(
      `/api/discounts/${encodeURIComponent(id)}/action?shop=${encodeURIComponent(shop)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, method }),
      },
    );
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['discounts']);
  }

  const sb = loadSandbox();
  const existing = sb.discounts ?? createSeedDiscounts();
  sb.discounts =
    action === 'delete'
      ? existing.filter((d) => d.id !== id)
      : existing.map((d) =>
          d.id === id
            ? { ...d, status: action === 'activate' ? ('ACTIVE' as const) : ('EXPIRED' as const) }
            : d,
        );
  saveSandbox(sb);
  return loadWorkspace();
}

export async function createScheduledCampaign(
  params: {
    name: string;
    filter: FilterSpec;
    targets: ProductVariant[];
    explicitSelection?: boolean;
    rule: PriceRule;
    scheduleType?: 'once' | 'weekly';
    timezone?: string;
    weeklyDays?: number[];
    weeklyStartTime?: string;
    weeklyEndTime?: string;
    syncNewProducts?: boolean;
    startsAt: string;
    endsAt: string;
    autoRevert: boolean;
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  const variantIds = params.explicitSelection ? params.targets.map((v) => v.id) : [];

  if (shouldUseBackend()) {
    const filterPayload =
      variantIds.length > 0 ? { ...params.filter, variantIds } : params.filter;
    const res = await apiFetch('/api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        name: params.name,
        filter: filterPayload,
        rule: params.rule,
        scheduleType: params.scheduleType ?? 'once',
        timezone: params.timezone,
        weeklyDays: params.weeklyDays,
        weeklyStartTime: params.weeklyStartTime,
        weeklyEndTime: params.weeklyEndTime,
        syncNewProducts: Boolean(params.syncNewProducts),
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        autoRevert: params.autoRevert,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['schedules']);
  }

  const sb = loadSandbox();
  const sale: ScheduledSale = {
    id: `sale_${Math.random().toString(36).slice(2, 10)}`,
    name: params.name,
    filterSummary: summarizeFilter(
      params.filter,
      params.targets.length,
      detectUiLocale(),
      current?.currencyCode || 'USD',
    ),
    filter: params.filter,
    variantIds,
    rule: params.rule,
    scheduleType: params.scheduleType ?? 'once',
    timezone: params.timezone,
    weeklyDays: params.weeklyDays,
    weeklyStartTime: params.weeklyStartTime,
    weeklyEndTime: params.weeklyEndTime,
    lastTriggeredWindowKey: null,
    syncNewProducts: Boolean(params.syncNewProducts),
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    autoRevert: params.autoRevert,
    status: 'scheduled',
    jobId: null,
    createdAt: new Date().toISOString(),
  };
  sb.schedules.unshift(sale);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function triggerScheduleAction(
  scheduleId: string,
  action: 'start' | 'revert' | 'delete',
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/schedules/${encodeURIComponent(scheduleId)}/action?shop=${encodeURIComponent(shop)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      },
    );
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(
      current,
      action === 'delete' ? ['schedules'] : ['products', 'jobs', 'schedules', 'omnibus', 'billing'],
    );
  }

  const sb = loadSandbox();
  const sale = sb.schedules.find((s) => s.id === scheduleId);
  if (!sale) return loadWorkspace();

  if (action === 'delete') {
    sb.schedules = sb.schedules.filter((s) => s.id !== scheduleId);
    saveSandbox(sb);
    return loadWorkspace();
  }

  if (action === 'start' && sale.status === 'scheduled') {
    const targets = filterVariants(
      sb.variants,
      !sale.syncNewProducts && sale.variantIds.length > 0
        ? { ...sale.filter, variantIds: sale.variantIds }
        : sale.filter,
    );
    const currencyCode = current?.currencyCode || 'USD';
    const snapshots = targets.map((v) => computePriceChange(v, sale.rule, currencyCode));
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    sb.variants = sb.variants.map((v) => {
      const s = byId.get(v.id);
      return s
        ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost }
        : v;
    });
    const nowIso = new Date().toISOString();
    const job: PriceJob = {
      id: `job_${Math.random().toString(36).slice(2, 10)}`,
      kind: 'flash_sale',
      title: `Flash Sale: ${sale.name}`,
      ruleSummary: summarizePriceRule(sale.rule, currencyCode, detectUiLocale()),
      status: 'applied',
      affectedCount: snapshots.length,
      hasSnapshot: snapshots.length > 0,
      snapshotCount: snapshots.length,
      createdAt: nowIso,
      revertedAt: null,
      snapshots,
    };
    sb.jobs.unshift(job);
    sale.status = 'active';
    sale.jobId = job.id;
    const skuById = new Map(targets.map((v) => [v.id, v.sku]));
    recordSandboxOmnibusObservations(
      sb,
      snapshots
        .filter((s) => s.guardrail !== 'skipped')
        .map((s) => ({
          variantId: s.variantId,
          productId: s.productId,
          title: s.productTitle,
          variantTitle: s.variantTitle,
          sku: skuById.get(s.variantId) ?? '',
          price: s.newPrice,
          compareAtPrice: s.newCompareAt,
          currency: currencyCode,
          recordedAt: nowIso,
          source: 'flash_sale' as const,
        })),
      shop,
    );
    saveSandbox(sb);
    return loadWorkspace();
  }

  if (action === 'revert' && sale.status === 'active') {
    if (sale.jobId) {
      await revertHistoryJob(sale.jobId, undefined, { skipMonthlyQuota: true });
      const reloaded = loadSandbox();
      const updatedSale = reloaded.schedules.find((s) => s.id === scheduleId);
      if (updatedSale) {
        if (updatedSale.scheduleType === 'weekly') {
          updatedSale.status = 'scheduled';
          updatedSale.jobId = null;
        } else {
          updatedSale.status = 'reverted';
        }
        saveSandbox(reloaded);
      }
      return loadWorkspace();
    }
    if (sale.scheduleType === 'weekly') {
      sale.status = 'scheduled';
      sale.jobId = null;
    } else {
      sale.status = 'reverted';
    }
    saveSandbox(sb);
  }
  return loadWorkspace();
}

export async function subscribeToPlan(
  tier: BillingTier,
  interval: BillingInterval = 'EVERY_30_DAYS',
  test?: boolean,
): Promise<{ confirmationUrl: string; subscriptionId: string }> {
  const body: Record<string, unknown> = { shop: getShopParam(), tier, interval };
  if (test !== undefined) body.test = test;
  const res = await apiFetch('/api/billing/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    confirmationUrl?: string;
    subscriptionId?: string;
    error?: string;
  };
  if (!res.ok || !data.confirmationUrl || !data.subscriptionId) {
    throw new Error(data.error || `Billing request failed (${res.status})`);
  }
  return { confirmationUrl: data.confirmationUrl, subscriptionId: data.subscriptionId };
}

export interface CancelSubscriptionResult {
  ok: boolean;
  plan: PlanKey;
  subscription: ActiveSubscriptionInfo | null;
  cancelledIds: string[];
  alreadyFree: boolean;
  workspace: WorkspaceSnapshot;
}

export function isSettingsBackendEnabled(): boolean {
  return shouldUseBackend();
}

export async function fetchShopSettings(): Promise<{ localePreference: LocalePreference } | null> {
  if (!shouldUseBackend()) return null;
  const shop = getShopParam();
  try {
    const res = await apiFetch(`/api/settings?shop=${encodeURIComponent(shop)}`);
    if (!res.ok) return null;
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    if (!isJson) return null;
    const data = (await res.json()) as { localePreference?: unknown };
    const localePreference =
      normalizeLocalePreference(typeof data.localePreference === 'string' ? data.localePreference : null) ??
      'auto';
    return { localePreference };
  } catch {
    return null;
  }
}

export async function saveShopSettings(
  localePreference: LocalePreference,
): Promise<{ localePreference: LocalePreference; persistedRemotely: boolean }> {
  if (!shouldUseBackend()) {
    return { localePreference, persistedRemotely: false };
  }
  const shop = getShopParam();
  const res = await apiFetch(`/api/settings?shop=${encodeURIComponent(shop)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ localePreference }),
  });
  if (!res.ok) throw await readApiError(res);
  const data = (await res.json()) as { localePreference?: unknown };
  const saved =
    normalizeLocalePreference(typeof data.localePreference === 'string' ? data.localePreference : null) ??
    localePreference;
  return { localePreference: saved, persistedRemotely: true };
}

function sanitizeWidgetTranslations(raw: unknown): WidgetTranslationsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleaned: WidgetTranslationsMap = {};
  for (const [localeKey, entry] of Object.entries(raw as Record<string, unknown>)) {
    const code = localeKey.trim();
    if (!code || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const strings: WidgetLocaleStrings = {};
    let hasValue = false;
    for (const field of WIDGET_STRING_KEYS) {
      const val = obj[field];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed) {
          strings[field] = trimmed;
          hasValue = true;
        }
      }
    }
    if (hasValue) cleaned[code] = strings;
  }
  return cleaned;
}

function normalizeShopLocales(raw: unknown): ShopLocaleInfo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: ShopLocaleInfo[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const locale = item.trim();
      if (locale && !seen.has(locale.toLowerCase())) {
        seen.add(locale.toLowerCase());
        list.push({ locale, published: true });
      }
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const locale = typeof obj.locale === 'string' ? obj.locale.trim() : '';
      if (locale && !seen.has(locale.toLowerCase())) {
        seen.add(locale.toLowerCase());
        list.push({
          locale,
          name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined,
          primary: Boolean(obj.primary),
          published: obj.published === undefined ? true : Boolean(obj.published),
        });
      }
    }
  }
  return list;
}

function loadSandboxWidgetTranslations(): WidgetTranslationsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WIDGET_TRANSLATIONS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeWidgetTranslations(JSON.parse(raw));
  } catch {
    return {};
  }
}

function saveSandboxWidgetTranslations(translations: WidgetTranslationsMap): WidgetTranslationsMap {
  const cleaned = sanitizeWidgetTranslations(translations);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(WIDGET_TRANSLATIONS_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // Ignore storage quota errors in private browsing.
    }
  }
  return cleaned;
}

export async function fetchWidgetTranslations(): Promise<WidgetTranslationsResponse> {
  if (shouldUseBackend()) {
    const shop = getShopParam();
    const res = await apiFetch(`/api/widget-translations?shop=${encodeURIComponent(shop)}`);
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as {
      shopLocales?: unknown;
      translations?: unknown;
      hasLocaleScope?: unknown;
    };
    return {
      shopLocales: normalizeShopLocales(data.shopLocales),
      translations: sanitizeWidgetTranslations(data.translations),
      hasLocaleScope: data.hasLocaleScope === undefined ? true : Boolean(data.hasLocaleScope),
    };
  }

  return {
    shopLocales: SANDBOX_SHOP_LOCALES,
    translations: loadSandboxWidgetTranslations(),
    hasLocaleScope: true,
  };
}

export async function saveWidgetTranslations(
  translations: WidgetTranslationsMap,
): Promise<{ ok: boolean; translations: WidgetTranslationsMap; persistedRemotely: boolean }> {
  const cleaned = sanitizeWidgetTranslations(translations);
  if (shouldUseBackend()) {
    const shop = getShopParam();
    const res = await apiFetch(`/api/widget-translations?shop=${encodeURIComponent(shop)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, translations: cleaned }),
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as { ok?: unknown; translations?: unknown };
    return {
      ok: data.ok === undefined ? true : Boolean(data.ok),
      translations:
        data.translations !== undefined
          ? sanitizeWidgetTranslations(data.translations)
          : cleaned,
      persistedRemotely: true,
    };
  }

  const saved = saveSandboxWidgetTranslations(cleaned);
  return { ok: true, translations: saved, persistedRemotely: false };
}

export async function cancelSubscription(
  current?: WorkspaceSnapshot | null,
): Promise<CancelSubscriptionResult> {
  const res = await apiFetch('/api/billing/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shop: getShopParam() }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    plan?: PlanKey;
    subscription?: ActiveSubscriptionInfo | null;
    cancelledIds?: string[];
    alreadyFree?: boolean;
    billing?: {
      plan: PlanKey;
      subscription?: ActiveSubscriptionInfo | null;
      limits: PlanLimits;
      monthlyVariantCount: number;
      monthlyRevertCount?: number;
    };
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new ApiError(data.error || `Billing cancellation error (${res.status})`, res.status);
  }
  const plan = data.billing?.plan ?? data.plan ?? 'free';
  const subscription = data.billing?.subscription ?? data.subscription ?? null;
  const workspace: WorkspaceSnapshot =
    current && data.billing
      ? {
          ...current,
          plan,
          subscription,
          limits: data.billing.limits,
          monthlyVariantCount: data.billing.monthlyVariantCount,
          monthlyRevertCount: data.billing.monthlyRevertCount ?? current.monthlyRevertCount,
        }
      : await loadWorkspace({ refreshBilling: true });

  return {
    ok: true,
    plan,
    subscription,
    cancelledIds: data.cancelledIds ?? [],
    alreadyFree: Boolean(data.alreadyFree),
    workspace,
  };
}

function getSandboxStoreDiscounts(sb: SandboxState, currencyCode = 'USD'): StoreDiscount[] {
  const base = createSeedStoreDiscounts();
  const extra = sb.discounts ?? createSeedDiscounts();
  const merged = [...base];
  const seen = new Set(merged.map((d) => d.id));
  for (const d of extra) {
    if (d.id === 'gid://shopify/DiscountAutomaticNode/9001') continue;
    if (d.status !== 'ACTIVE' && d.status !== 'SCHEDULED') continue;
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    merged.push(autoDiscountToStoreDiscount(d, currencyCode));
  }
  return merged;
}

export async function fetchMarginAuditDiscounts(
  includeScheduled = false,
): Promise<{
  discounts: StoreDiscount[];
  collectionMembership: CollectionMembershipMap;
  currencyCode: string;
}> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const qs = new URLSearchParams({
      shop,
      ...(includeScheduled ? { includeScheduled: '1' } : {}),
    });
    const res = await apiFetch(`/api/margin-audit/discounts?${qs.toString()}`);
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as {
      discounts: StoreDiscount[];
      collectionMembership: CollectionMembershipMap;
      currencyCode: string;
    };
  }
  const sb = loadSandbox();
  const all = getSandboxStoreDiscounts(sb, 'USD');
  const discounts = includeScheduled
    ? all
    : all.filter((d) => d.status === 'ACTIVE');
  return {
    discounts,
    collectionMembership: { byCollectionId: {}, titleByCollectionId: {} },
    currencyCode: 'USD',
  };
}

export async function scanMarginAudit(
  options: MarginAuditScanOptions = {},
  current?: WorkspaceSnapshot | null,
): Promise<MarginAuditScanResult> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/margin-audit/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...options }),
    });
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as MarginAuditScanResult;
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const discounts = getSandboxStoreDiscounts(sb, currencyCode);
  return runClientMarginAudit(sb.variants, discounts, options, currencyCode);
}

export async function applySafeFloorPrices(
  params: {
    variantIds: string[];
    options: MarginAuditScanOptions;
  },
  current?: WorkspaceSnapshot | null,
): Promise<{ workspace: WorkspaceSnapshot; appliedCount: number; skippedCount: number }> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/margin-audit/apply-safe-prices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        variantIds: params.variantIds,
        ...params.options,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as { appliedCount: number; skippedCount: number };
    const workspace = await refreshWorkspace(current, ['products', 'jobs', 'omnibus', 'billing']);
    return {
      workspace,
      appliedCount: data.appliedCount,
      skippedCount: data.skippedCount,
    };
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const assumptions = normalizeMarginAuditAssumptions(params.options);
  const discounts = getSandboxStoreDiscounts(sb, currencyCode);
  const scan = runClientMarginAudit(sb.variants, discounts, assumptions, currencyCode);

  const variantById = new Map(sb.variants.map((v) => [v.id, v]));
  const auditById = new Map(scan.items.map((item) => [item.variantId, item]));
  const uniqueIds = Array.from(new Set(params.variantIds));

  const snapshots: SnapshotItem[] = [];
  let skippedCount = 0;
  for (const variantId of uniqueIds) {
    const variant = variantById.get(variantId);
    const audit = auditById.get(variantId);
    if (
      !variant ||
      !audit ||
      audit.recommendedSafePrice === null ||
      audit.recommendedSafePrice <= variant.price + 1e-6
    ) {
      skippedCount += 1;
      continue;
    }
    const newPrice = audit.recommendedSafePrice;
    const newCompareAt = normalizeCompareAt(
      variant.compareAtPrice,
      newPrice,
      'keep',
      assumptions.rounding,
      currencyCode,
    );
    snapshots.push({
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice: variant.price,
      newPrice,
      unclampedPrice: variant.price,
      guardrail: 'clamped',
      prevCompareAt: variant.compareAtPrice,
      newCompareAt,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
    });
  }

  if (snapshots.length === 0) {
    throw new ApiError(
      'None of the selected variants require a price increase to meet the target margin floor.',
      400,
    );
  }

  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt } : v;
  });

  const nowIso = new Date().toISOString();
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'price',
    title: `Safe Floor Prices (Min ${assumptions.minMarginPct}% net margin)`,
    ruleSummary: `Discount-stacking safe floor · min ${assumptions.minMarginPct}% net margin (fee ${assumptions.feePct}%+${assumptions.fixedFee}${assumptions.shippingCost > 0 ? `, ship ${assumptions.shippingCost}` : ''}${assumptions.rounding === '99' ? ', .99' : ''})`,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: true,
    snapshotCount: snapshots.length,
    createdAt: nowIso,
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  const workspace = await loadWorkspace();
  return { workspace, appliedCount: snapshots.length, skippedCount };
}

export async function fetchOmnibusLedger(): Promise<OmnibusLedgerResponse> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(`/api/omnibus/ledger?shop=${encodeURIComponent(shop)}`);
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as OmnibusLedgerResponse;
  }
  const sb = loadSandbox();
  const records = sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, 'USD');
  return buildOmnibusLedgerResponse(records, 'USD');
}

export async function checkOmnibusPrices(
  items: OmnibusCheckItemInput[],
  currency?: string,
): Promise<OmnibusCheckResponse> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/omnibus/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, items, currency }),
    });
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as OmnibusCheckResponse;
  }
  const sb = loadSandbox();
  const records = sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, 'USD');
  return checkOmnibusItems(items, records, currency || 'USD');
}

export async function captureOmnibusBaseline(
  current?: WorkspaceSnapshot | null,
): Promise<{ workspace: WorkspaceSnapshot; capturedCount: number }> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/omnibus/snapshot-baseline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop }),
    });
    if (!res.ok) throw await readApiError(res);
    const data = (await res.json()) as OmnibusLedgerResponse & { capturedCount?: number };
    const nextWorkspace: WorkspaceSnapshot = current
      ? {
          ...current,
          omnibusLedger: {
            currency: data.currency,
            lastBaselineAt: data.lastBaselineAt,
            summary: data.summary,
            records: data.records,
          },
        }
      : await loadWorkspace();
    return {
      workspace: nextWorkspace,
      capturedCount: data.capturedCount ?? data.records.length,
    };
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const nowIso = new Date().toISOString();
  recordSandboxOmnibusObservations(
    sb,
    sb.variants.map((v) => ({
      variantId: v.id,
      productId: v.productId,
      title: v.productTitle,
      variantTitle: v.variantTitle,
      sku: v.sku,
      price: v.price,
      compareAtPrice: v.compareAtPrice,
      currency: currencyCode,
      recordedAt: nowIso,
      source: 'baseline' as const,
    })),
    shop,
  );
  saveSandbox(sb);
  const nextWorkspace = await loadWorkspace();
  return { workspace: nextWorkspace, capturedCount: sb.variants.length };
}

export async function syncOmnibusMetafields(
  current?: WorkspaceSnapshot | null,
  variantIds?: string[],
): Promise<OmnibusMetafieldSyncResult> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/omnibus/sync-metafields', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, ...(variantIds?.length ? { variantIds } : {}) }),
    });
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as OmnibusMetafieldSyncResult;
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const ledger = buildOmnibusLedgerResponse(
    sb.omnibusLedger ?? createSeedOmnibusLedger(sb.variants, shop, currencyCode),
    currencyCode,
  );
  const idSet = variantIds?.length ? new Set(variantIds) : null;
  const eligible = ledger.records.filter(
    (r) => r.lowestPrice30d !== null && (!idSet || idSet.has(r.variantId)),
  );
  return {
    syncedCount: eligible.length,
    batchCount: Math.ceil(eligible.length / OMNIBUS_METAFIELD_BATCH_SIZE),
    userErrors: [],
    syncedAt: new Date().toISOString(),
    simulated: true,
  };
}

export async function previewCsvImport(
  params: { csv: string; guardrail?: CsvGuardrailOptions },
  current?: WorkspaceSnapshot | null,
): Promise<CsvPreviewResult> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/csv/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop, csv: params.csv, guardrail: params.guardrail }),
    });
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as CsvPreviewResult;
  }
  const sb = loadSandbox();
  const variants = current?.variants ?? sb.variants;
  const currencyCode = current?.currencyCode || 'USD';
  return previewCsvImportLocal(variants, params.csv, params.guardrail ?? {}, currencyCode);
}

export async function runCsvImportApply(
  params: { title?: string; csv: string; guardrail?: CsvGuardrailOptions },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/csv/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        csv: params.csv,
        guardrail: params.guardrail,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['products', 'jobs', 'omnibus', 'billing']);
  }

  const sb = loadSandbox();
  const currencyCode = current?.currencyCode || 'USD';
  const preview = previewCsvImportLocal(sb.variants, params.csv, params.guardrail ?? {}, currencyCode);
  const changed = preview.matched.filter((m) => m.changed);
  if (changed.length === 0) {
    throw new Error('No changed variants found in this CSV import.');
  }
  const snapshots = changed.map((m) => m.snapshot);
  const byVariantId = new Map(snapshots.map((s) => [s.variantId, s]));
  const productPatchById = new Map<
    string,
    { title?: string; status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'; tags?: string[] }
  >();
  for (const s of snapshots) {
    const patch = productPatchById.get(s.productId) ?? {};
    if (s.newTitle !== undefined && s.newTitle !== s.prevTitle) patch.title = s.newTitle;
    if (s.newStatus !== undefined && s.newStatus !== s.prevStatus) patch.status = s.newStatus;
    if (s.newTags.join('|') !== s.prevTags.join('|')) patch.tags = s.newTags;
    productPatchById.set(s.productId, patch);
  }
  sb.variants = sb.variants.map((v) => {
    const s = byVariantId.get(v.id);
    const pPatch = productPatchById.get(v.productId);
    if (!s && !pPatch) return v;
    return {
      ...v,
      ...(s ? { price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost } : {}),
      ...(pPatch?.title !== undefined ? { productTitle: pPatch.title } : {}),
      ...(pPatch?.status !== undefined ? { status: pPatch.status } : {}),
      ...(pPatch?.tags !== undefined ? { tags: pPatch.tags } : {}),
    };
  });

  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'csv_import',
    title: params.title?.trim() || 'CSV Bulk Import',
    ruleSummary: `CSV import · ${snapshots.length} variants · fields: ${preview.detectedColumns.join(', ')}`,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function runBulkCatalogEdit(
  params: { title: string; targets: ProductVariant[]; rule: CatalogRule },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/catalog/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['products', 'jobs', 'billing']);
  }

  const sb = loadSandbox();
  const snapshots = params.targets
    .map((v) => computeCatalogChange(v, params.rule))
    .filter(
      (s) =>
        s.newTitle !== s.prevTitle ||
        s.newStatus !== s.prevStatus ||
        s.newVendor !== s.prevVendor ||
        s.newProductType !== s.prevProductType,
    );
  if (snapshots.length === 0) {
    throw new Error('No catalog fields would change for the selected products.');
  }
  const byProductId = new Map<string, (typeof snapshots)[number]>();
  for (const s of snapshots) {
    if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
  }
  sb.variants = sb.variants.map((v) => {
    const s = byProductId.get(v.productId);
    if (!s) return v;
    return {
      ...v,
      productTitle: s.newTitle ?? v.productTitle,
      status: s.newStatus ?? v.status,
      vendor: s.newVendor ?? v.vendor,
      productType: s.newProductType ?? v.productType,
    };
  });
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'catalog',
    title: params.title || 'Bulk Catalog Update',
    ruleSummary: summarizeCatalogRule(params.rule, detectUiLocale()),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}

export async function fetchLocations(): Promise<{ locations: ShopifyLocation[]; connected: boolean }> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(`/api/locations?shop=${encodeURIComponent(shop)}`);
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as { locations: ShopifyLocation[]; connected: boolean };
  }
  return { locations: SANDBOX_LOCATIONS, connected: false };
}

export async function fetchInventoryLevels(
  locationId: string,
): Promise<{ levels: Record<string, number>; connected: boolean }> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch(
      `/api/inventory/levels?shop=${encodeURIComponent(shop)}&locationId=${encodeURIComponent(locationId)}`,
    );
    if (!res.ok) throw await readApiError(res);
    return (await res.json()) as { levels: Record<string, number>; connected: boolean };
  }
  const sb = loadSandbox();
  const levels: Record<string, number> = {};
  for (const v of sb.variants) levels[v.id] = v.inventoryQuantity ?? 0;
  return { levels, connected: false };
}

export async function runBulkInventoryEdit(
  params: {
    title: string;
    locationId: string;
    locationName: string;
    targets: ProductVariant[];
    rule: InventoryRule;
    levels?: Record<string, number>;
  },
  current?: WorkspaceSnapshot | null,
): Promise<WorkspaceSnapshot> {
  const shop = getShopParam();
  if (shouldUseBackend()) {
    const res = await apiFetch('/api/inventory/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shop,
        title: params.title,
        locationId: params.locationId,
        locationName: params.locationName,
        filter: { variantIds: params.targets.map((v) => v.id) },
        rule: params.rule,
      }),
    });
    if (!res.ok) throw await readApiError(res);
    return refreshWorkspace(current, ['products', 'jobs', 'billing']);
  }

  const sb = loadSandbox();
  const snapshots = params.targets.map((v) =>
    computeInventoryChange(
      v,
      params.rule,
      params.locationId,
      params.locationName,
      params.levels?.[v.id],
    ),
  );
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  sb.variants = sb.variants.map((v) => {
    const s = byId.get(v.id);
    return s && s.newInventory !== undefined ? { ...v, inventoryQuantity: s.newInventory } : v;
  });
  const job: PriceJob = {
    id: `job_${Math.random().toString(36).slice(2, 10)}`,
    kind: 'inventory',
    title: params.title || 'Bulk Inventory Update',
    ruleSummary: summarizeInventoryRule(params.rule, params.locationName, detectUiLocale()),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  sb.jobs.unshift(job);
  saveSandbox(sb);
  return loadWorkspace();
}
