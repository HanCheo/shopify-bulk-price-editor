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

export type BillingTier = 'growth' | 'pro';

export type BillingInterval = 'EVERY_30_DAYS' | 'ANNUAL';

export interface ProductVariant {
  id: string;
  productId: string;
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
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  inventoryQuantity?: number;
}

export interface FilterSpec {
  search: string;
  collection: string;
  vendor: string;
  productType: string;
  status: '' | 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  tag: string;
  tags: string[];
  tagMatchMode: 'any' | 'all';
  excludeTag: string;
  minPrice: string;
  maxPrice: string;
  minInventory: string;
  maxInventory: string;
  minMarginPct: string;
  maxMarginPct: string;
  hasCompareAt: '' | 'yes' | 'no';
}

export interface PriceRule {
  op: PriceOp;
  value: number;
  compareAtMode: CompareAtMode;
  compareAtPct: number;
  rounding: CharmRounding;
  marginFloorPct: number | null;
  marginFloorMode: MarginFloorMode;
  unitCostOp: 'keep' | 'set' | 'adjust_pct';
  unitCostValue: number;
}

export interface TagRule {
  op: TagOp;
  tagsInput: string;
  replaceFrom: string;
  replaceTo: string;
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
}

export interface PriceJob {
  id: string;
  kind: 'price' | 'tags' | 'flash_sale';
  title: string;
  ruleSummary: string;
  status: 'applied' | 'reverted';
  affectedCount: number;
  hasSnapshot: boolean;
  snapshotCount: number;
  createdAt: string;
  revertedAt: string | null;
  snapshots: SnapshotItem[];
}

export interface ScheduledSale {
  id: string;
  name: string;
  filterSummary: string;
  filter: FilterSpec;
  variantIds: string[];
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

export type ConsoleTab = 'price' | 'flash' | 'history' | 'tags' | 'plans';
