export type PriceOp =
  | 'keep'
  | 'decrease_pct'
  | 'increase_pct'
  | 'decrease_amt'
  | 'increase_amt'
  | 'fixed';

export type CompareAtMode =
  | 'keep'
  | 'move_current'
  | 'clear'
  | 'add_pct';

export type CharmRounding = 'none' | '99' | '95' | '00';

export type MarginFloorMode = 'skip' | 'clamp';

export type TagOp = 'add' | 'remove' | 'replace';

export type BillingTier = 'growth' | 'pro' | 'scale';

export type PlanKey = 'free' | BillingTier;

export type BillingInterval = 'EVERY_30_DAYS' | 'ANNUAL';

export type SupportedLocale =
  | 'en'
  | 'ko'
  | 'ja'
  | 'es'
  | 'fr'
  | 'de'
  | 'zh-CN'
  | 'zh-TW'
  | 'pt-BR'
  | 'pt-PT'
  | 'it'
  | 'nl'
  | 'sv'
  | 'da'
  | 'fi'
  | 'nb'
  | 'pl'
  | 'cs'
  | 'th'
  | 'tr'
  | 'vi'
  | 'id';

export type LocalePreference = 'auto' | SupportedLocale;

export const VALID_LOCALE_PREFERENCES: readonly LocalePreference[] = [
  'auto',
  'en',
  'ko',
  'ja',
  'es',
  'fr',
  'de',
  'zh-CN',
  'zh-TW',
  'pt-BR',
  'pt-PT',
  'it',
  'nl',
  'sv',
  'da',
  'fi',
  'nb',
  'pl',
  'cs',
  'th',
  'tr',
  'vi',
  'id',
] as const;

const VALID_LOCALE_PREFERENCE_SET = new Set<string>(VALID_LOCALE_PREFERENCES);
const CANONICAL_LOCALE_PREFERENCE_MAP = new Map<string, LocalePreference>(
  VALID_LOCALE_PREFERENCES.map((locale) => [locale.toLowerCase(), locale]),
);

function resolveCanonicalLocalePreference(value: unknown): LocalePreference | null {
  if (typeof value !== 'string') return null;
  const normalizedKey = value.trim().replace(/_/g, '-').toLowerCase();
  return CANONICAL_LOCALE_PREFERENCE_MAP.get(normalizedKey) ?? null;
}

export function isValidLocalePreference(value: unknown): value is LocalePreference {
  return typeof value === 'string' && VALID_LOCALE_PREFERENCE_SET.has(value);
}

export function normalizeLocalePreference(value: unknown): LocalePreference {
  return resolveCanonicalLocalePreference(value) ?? 'auto';
}

export interface ShopSettings {
  localePreference: LocalePreference;
}

export function parseShopSettingsInput(body: unknown): { settings?: ShopSettings; error?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }
  const raw = (body as Record<string, unknown>).localePreference;
  const canonical = resolveCanonicalLocalePreference(raw);
  if (!canonical) {
    return {
      error: `Invalid localePreference. Expected one of: ${VALID_LOCALE_PREFERENCES.join(', ')}`,
    };
  }
  return { settings: { localePreference: canonical } };
}

export interface ActiveSubscriptionInfo {
  id: string;
  name: string;
  status: string;
  interval: BillingInterval | null;
  currentPeriodEnd: string | null;
}

export interface PlanLimits {
  name: string;
  monthlyPrice: number;
  annualPrice: number;
  trialDays: number;
  maxVariantsPerJob: number;
  monthlyVariantLimit: number | null;
  maxMonthlyReverts: number | null;
  maxActiveSchedules: number;
  maxAutoDiscounts: number | null;
  allowWeeklySchedule: boolean;
  allowNewProductSync: boolean;
  allowCostEditor: boolean;
  allowMarketPrices: boolean;
  maxSnapshotJobs: number;
  snapshotRetentionDays: number;
  maxSnapshotRows: number;
}

export class PlanLimitError extends Error {
  readonly statusCode = 402;

  constructor(message: string) {
    super(message);
    this.name = 'PlanLimitError';
  }
}

export class ValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

export class ConflictError extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class MissingScopeError extends Error {
  readonly statusCode = 403;
  readonly missingScope: string;

  constructor(message: string, missingScope: string) {
    super(message);
    this.name = 'MissingScopeError';
    this.missingScope = missingScope;
  }
}

export interface ProductVariant {
  id: string;
  productId: string;
  handle?: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  vendor: string;
  productType: string;
  collections: string[];
  tags: string[];
  price: number;
  compareAtPrice: number | null;
  unitCost: number | null;
  inventoryItemId?: string;
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  inventoryQuantity?: number;
  imageUrl?: string | null;
}

export interface ShopifyLocation {
  id: string;
  name: string;
  isActive: boolean;
}

export interface CatalogRule {
  titleOp?: 'keep' | 'prefix' | 'suffix' | 'replace';
  titleValue?: string;
  titleFind?: string;
  titleReplace?: string;
  status?: '' | 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  vendorOp?: 'keep' | 'set';
  vendorValue?: string;
  productTypeOp?: 'keep' | 'set';
  productTypeValue?: string;
}

export interface InventoryRule {
  op: 'set' | 'increase' | 'decrease';
  value: number;
}

export interface CsvGuardrailOptions extends NetCostAssumptions {
  marginFloorPct?: number | null;
  marginFloorMode?: MarginFloorMode;
}

export interface FilterSpec {
  search?: string;
  collection?: string;
  collections?: string[];
  vendor?: string;
  productType?: string;
  status?: '' | 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  tag?: string;
  tags?: string[];
  tagMatchMode?: 'any' | 'all';
  excludeTag?: string;
  minPrice?: number | string;
  maxPrice?: number | string;
  minInventory?: number | string;
  maxInventory?: number | string;
  minMarginPct?: number | string;
  maxMarginPct?: number | string;
  hasCompareAt?: '' | 'yes' | 'no';
  variantIds?: string[];
}

export interface NetCostAssumptions {
  paymentFeePct?: number;
  paymentFeeFixed?: number;
  shippingCost?: number;
}

export interface PriceRule extends NetCostAssumptions {
  op: PriceOp;
  value: number;
  compareAtMode: CompareAtMode;
  compareAtPct?: number;
  rounding: CharmRounding;
  marginFloorPct?: number | null;
  marginFloorMode?: MarginFloorMode;
  includeDiscountStacking?: boolean;
  unitCostOp?: 'keep' | 'set' | 'adjust_pct';
  unitCostValue?: number;
}

export interface TagRule {
  op: TagOp;
  tags: string[];
  replaceFrom?: string;
  replaceTo?: string;
}

export interface MarketFixedPrice {
  variantId: string;
  price: number;
  compareAtPrice: number | null;
  originType: 'FIXED' | 'RELATIVE';
}

export interface MarketCatalogInfo {
  id: string;
  title: string;
  priceListId: string;
  currencyCode: string;
  adjustmentType?: string;
  adjustmentValue?: number;
  fixedPrices: Record<string, MarketFixedPrice>;
}

export interface MarketPriceRule {
  mode: 'apply' | 'reset';
  op: PriceOp;
  value: number;
  compareAtMode: CompareAtMode;
  compareAtPct?: number;
  rounding: CharmRounding;
}

export type DiscountStudioType = 'code' | 'automatic' | 'bxgy';

export type DiscountDeliveryMethod = 'code' | 'automatic';

export type DiscountScope = 'all' | 'products' | 'collections';

export interface AutoDiscount {
  id: string;
  title: string;
  status: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
  valueType: 'percentage' | 'amount' | 'bxgy';
  value: number;
  scope: DiscountScope;
  productIds: string[];
  productCount: number;
  startsAt: string;
  endsAt: string | null;
  combinesWith: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  summary: string;
  method?: DiscountDeliveryMethod;
  category?: 'basic' | 'bxgy';
  code?: string | null;
  shareUrl?: string | null;
  buyQuantity?: number;
  getQuantity?: number;
  getDiscountPct?: number;
  collections?: string[];
}

export interface CreateAutoDiscountInput {
  title: string;
  valueType: 'percentage' | 'amount';
  value: number;
  scope: 'all' | 'products';
  productIds: string[];
  startsAt: string;
  endsAt: string | null;
  combinesWith: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
}

export interface DiscountDraftInput {
  title?: string;
  type: DiscountStudioType;
  method?: DiscountDeliveryMethod;
  code?: string;
  valueType: 'percentage' | 'amount';
  value: number;
  buyQuantity?: number;
  getQuantity?: number;
  getDiscountPct?: number;
  scope: DiscountScope;
  productIds?: string[];
  collections?: string[];
  startsAt?: string;
  endsAt?: string | null;
  combinesWith?: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  feePct?: number;
  fixedFee?: number;
  shippingCost?: number;
  minMarginPct?: number;
  includeScheduled?: boolean;
  blockIfLoss?: boolean;
}

export interface DiscountSimulationRiskItem {
  variantId: string;
  productId: string;
  title: string;
  variantTitle: string;
  sku: string;
  price: number;
  unitCost: number;
  effectiveCheckoutPrice: number;
  netProfit: number;
  netMarginPct: number;
  stackedWith: string[];
}

export interface DiscountSimulationResult {
  simulatedAt: string;
  currencyCode: string;
  affectedItemCount: number;
  costedItemCount: number;
  missingCostCount: number;
  safeItemCount: number;
  lossMakingItemCount: number;
  belowFloorItemCount: number;
  worstCaseMarginPct: number | null;
  worstUnitLoss: number;
  recommendedSafeMaxPct: number | null;
  recommendedSafeMaxAmount: number | null;
  effectiveDraftPct: number;
  sampleAtRiskItems: DiscountSimulationRiskItem[];
  assumptions: MarginAuditAssumptions;
}

export interface SnapshotItem {
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string;
  prevPrice: number;
  newPrice: number;
  unclampedPrice?: number;
  guardrail?: 'none' | 'skipped' | 'clamped';
  prevCompareAt: number | null;
  newCompareAt: number | null;
  prevCost: number | null;
  newCost: number | null;
  prevTags: string[];
  newTags: string[];
  inventoryItemId?: string;
  prevMarketFixed?: boolean;
  newMarketFixed?: boolean;
  fxUnavailable?: boolean;
  prevTitle?: string;
  newTitle?: string;
  prevStatus?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  newStatus?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  prevVendor?: string;
  newVendor?: string;
  prevProductType?: string;
  newProductType?: string;
  locationId?: string;
  locationName?: string;
  prevInventory?: number;
  newInventory?: number;
}

export interface JobRuleConfig {
  filter?: Partial<FilterSpec>;
  rule?: Partial<PriceRule>;
  tagRule?: {
    op: TagOp;
    tags?: string[];
    tagsInput?: string;
    replaceFrom?: string;
    replaceTo?: string;
  } | null;
}

export interface ProductHistoryEntry {
  jobId: string;
  jobTitle: string;
  jobKind: PriceJob['kind'];
  jobStatus: PriceJob['status'];
  ruleSummary: string;
  createdAt: string;
  revertedAt: string | null;
  currencyCode?: string;
  hasConfig: boolean;
  config?: JobRuleConfig;
  productId: string;
  variantId: string;
  productTitle: string;
  variantTitle: string;
  prevPrice: number;
  newPrice: number;
  prevCompareAt: number | null;
  newCompareAt: number | null;
  prevCost: number | null;
  newCost: number | null;
  prevTags: string[];
  newTags: string[];
  guardrail?: SnapshotItem['guardrail'];
  prevTitle?: string;
  newTitle?: string;
  prevStatus?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  newStatus?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  prevVendor?: string;
  newVendor?: string;
  prevProductType?: string;
  newProductType?: string;
  locationName?: string;
  prevInventory?: number;
  newInventory?: number;
}

export interface PriceJob {
  id: string;
  shop: string;
  kind: 'price' | 'tags' | 'flash_sale' | 'market_price' | 'csv_import' | 'catalog' | 'inventory';
  title: string;
  ruleSummary: string;
  status: 'applied' | 'reverted';
  affectedCount: number;
  hasSnapshot: boolean;
  snapshotCount: number;
  createdAt: string;
  revertedAt: string | null;
  marketMeta?: {
    priceListId: string;
    marketTitle: string;
    currencyCode: string;
  };
  config?: JobRuleConfig;
  snapshots: SnapshotItem[];
}

export interface ScheduledSale {
  id: string;
  shop: string;
  name: string;
  filter: FilterSpec;
  rule: PriceRule;
  scheduleType?: 'once' | 'weekly';
  timezone?: string;
  weeklyDays?: number[];
  weeklyStartTime?: string;
  weeklyEndTime?: string;
  lastTriggeredWindowKey?: string | null;
  syncNewProducts?: boolean;
  startsAt: string;
  endsAt: string;
  autoRevert: boolean;
  status: 'scheduled' | 'active' | 'reverted';
  jobId: string | null;
  createdAt: string;
}

export interface ShopSession {
  shop: string;
  accessToken: string;
  scope: string;
  plan: PlanKey;
  installedAt: string;
  updatedAt: string;
  refreshToken?: string | null;
  tokenExpiresAt?: string | null;
  refreshTokenExpiresAt?: string | null;
  monthlyVariantCount?: number;
  usageMonth?: string | null;
  monthlyRevertCount?: number;
  revertUsageMonth?: string | null;
  localePreference?: LocalePreference;
}

export type MarginAuditDiscountKind = 'product' | 'order' | 'shipping' | 'bxgy';
export type MarginAuditDiscountType = 'automatic' | 'code';
export type MarginAuditRounding = 'none' | '99';
export type MarginAuditRiskStatus = 'loss' | 'below_floor' | 'missing_cost' | 'healthy';

export interface StoreDiscount {
  id: string;
  title: string;
  code?: string | null;
  kind: MarginAuditDiscountKind;
  type: MarginAuditDiscountType;
  status: 'ACTIVE' | 'SCHEDULED' | 'EXPIRED';
  startsAt: string | null;
  endsAt: string | null;
  valueType: 'percentage' | 'amount' | 'free_shipping' | 'bxgy';
  value: number;
  valueCurrency?: string | null;
  valueLabel: string;
  allItems: boolean;
  productIds: string[];
  variantIds: string[];
  collectionIds: string[];
  combinesWith: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
}

export interface StackedDiscountContribution {
  id: string;
  title: string;
  code?: string;
  kind: MarginAuditDiscountKind;
  type: MarginAuditDiscountType;
  valueLabel: string;
  discountAmount: number;
}

export interface MarginAuditAssumptions {
  feePct: number;
  fixedFee: number;
  shippingCost: number;
  minMarginPct: number;
  includeScheduled: boolean;
  rounding: MarginAuditRounding;
}

export interface MarginAuditItem {
  variantId: string;
  productId: string;
  title: string;
  variantTitle: string;
  sku: string;
  price: number;
  compareAtPrice: number | null;
  unitCost: number | null;
  currency: string;
  effectiveCheckoutPrice: number;
  stackedDiscountTotal: number;
  shippingAbsorbed: number;
  paymentFee: number;
  netProfit: number | null;
  netMarginPct: number | null;
  worstCaseStack: StackedDiscountContribution[];
  bxgyWarnings: string[];
  riskStatus: MarginAuditRiskStatus;
  recommendedSafePrice: number | null;
}

export interface MarginAuditSummary {
  totalVariants: number;
  lossCount: number;
  belowFloorCount: number;
  missingCostCount: number;
  healthyCount: number;
  worstUnitLoss: number;
  activeDiscountCount: number;
  combinableDiscountCount: number;
}

export interface MarginAuditScanResult {
  scannedAt: string;
  currencyCode: string;
  assumptions: MarginAuditAssumptions;
  summary: MarginAuditSummary;
  discounts: StoreDiscount[];
  items: MarginAuditItem[];
}

export type OmnibusObservationSource = 'baseline' | 'bulk_edit' | 'flash_sale' | 'revert';

export type OmnibusComplianceStatus =
  | 'compliant'
  | 'violation'
  | 'no_sale'
  | 'insufficient_history';

export interface OmnibusPriceEntry {
  price: number;
  recordedAt: string;
  source: OmnibusObservationSource;
  compareAtPrice?: number | null;
}

export interface OmnibusLedgerRecord {
  shop: string;
  variantId: string;
  productId: string;
  currency: string;
  title: string;
  variantTitle: string;
  sku: string;
  lowestPrice30d: number | null;
  lowestRecordedAt: string | null;
  latestPrice: number;
  latestCompareAtPrice: number | null;
  observationCount: number;
  entries: OmnibusPriceEntry[];
  updatedAt?: string;
}

export interface OmnibusObservationInput {
  variantId: string;
  productId: string;
  currency?: string | null;
  title: string;
  variantTitle: string;
  sku?: string;
  price: number;
  compareAtPrice: number | null;
  recordedAt: string;
  source: OmnibusObservationSource;
}

export interface OmnibusEvaluation {
  variantId: string;
  currency: string;
  price: number;
  compareAtPrice: number | null;
  lowestPrice30d: number | null;
  lowestRecordedAt: string | null;
  observationCount: number;
  status: OmnibusComplianceStatus;
  compliantCompareAtPrice: number | null;
  explanation: string;
}

export interface OmnibusLedgerViewRecord extends OmnibusLedgerRecord {
  status: OmnibusComplianceStatus;
  compliantCompareAtPrice: number | null;
  explanation: string;
}

export interface OmnibusLedgerSummary {
  totalTracked: number;
  compliantCount: number;
  violationCount: number;
  noSaleCount: number;
  insufficientHistoryCount: number;
}

export interface OmnibusLedgerResponse {
  currency: string;
  lastBaselineAt: string | null;
  summary: OmnibusLedgerSummary;
  records: OmnibusLedgerViewRecord[];
}

export interface OmnibusCheckItemInput {
  variantId: string;
  price: number;
  compareAtPrice?: number | null;
  currency?: string;
}

export interface OmnibusMetafieldSyncResult {
  syncedCount: number;
  batchCount: number;
  userErrors: Array<{ field?: string[]; message: string }>;
}

export type MarketRoundingMode =
  | 'none'
  | 'dot99'
  | 'dot95'
  | 'dot00'
  | 'krw900'
  | 'jpy980';

export interface MarketsMarginLockInput {
  marketId?: string;
  priceListId?: string;
  currency?: string;
  fxRate: number;
  vatPct: number;
  taxInclusive: boolean;
  intlShippingCost: number;
  intlShippingInBase?: boolean;
  paymentFeePct?: number;
  fixedFeeLocal?: number;
  targetNetMarginPct: number;
  rounding: MarketRoundingMode;
  filter?: FilterSpec;
  title?: string;
}

export interface MarketsMarginLockItem {
  variantId: string;
  productId: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  basePrice: number;
  unitCostBase: number | null;
  unitCostLocal: number | null;
  currentMarketPrice: number | null;
  prevMarketFixed: boolean;
  rawMinPrice: number | null;
  lockedPrice: number | null;
  netRevenueLocal: number | null;
  vatAmountLocal: number | null;
  paymentFeeLocal: number | null;
  intlShippingLocal: number;
  netProfitLocal: number | null;
  netMarginPct: number | null;
  meetsTarget: boolean;
  missingCost: boolean;
}

export interface MarketsMarginLockSummary {
  totalVariants: number;
  lockableCount: number;
  missingCostCount: number;
  avgNetMarginPct: number | null;
  minNetMarginPct: number | null;
  currency: string;
  fxRate: number;
  vatPct: number;
  taxInclusive: boolean;
  rounding: MarketRoundingMode;
}

export type MarginDriftCadenceHours = 6 | 12 | 24;

export interface MarginDriftConfig {
  enabled: boolean;
  minMarginPct: number;
  feePct: number;
  fixedFee: number;
  shippingCost: number;
  cadenceHours: MarginDriftCadenceHours;
  webhookUrl: string | null;
  lastCheckedAt: string | null;
  lastAlertAt: string | null;
}

export interface MarginDriftRiskItem {
  variantId: string;
  title: string;
  price: number;
  netMarginPct: number;
  netProfit: number;
}

export type MarginDriftWebhookStatus = 'none' | 'sent' | 'failed' | 'blocked';

export interface MarginDriftAlert {
  id: string;
  checkedAt: string;
  lossCount: number;
  belowFloorCount: number;
  missingCostCount: number;
  worstUnitLoss: number;
  topRisks: MarginDriftRiskItem[];
  webhookStatus: MarginDriftWebhookStatus;
  acknowledged: boolean;
}
