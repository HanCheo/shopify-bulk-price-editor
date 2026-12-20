export type PriceOp =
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
  inventoryItemId?: string;
}

export interface FilterSpec {
  search?: string;
  collection?: string;
  vendor?: string;
  tag?: string;
  minPrice?: number;
  maxPrice?: number;
  variantIds?: string[];
}

export interface PriceRule {
  op: PriceOp;
  value: number;
  compareAtMode: CompareAtMode;
  compareAtPct?: number;
  rounding: CharmRounding;
  marginFloorPct?: number | null;
  marginFloorMode?: MarginFloorMode;
  unitCostOp?: 'keep' | 'set' | 'adjust_pct';
  unitCostValue?: number;
}

export interface TagRule {
  op: TagOp;
  tags: string[];
  replaceFrom?: string;
  replaceTo?: string;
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
  shop: string;
  kind: 'price' | 'tags' | 'flash_sale';
  title: string;
  ruleSummary: string;
  status: 'applied' | 'reverted';
  affectedCount: number;
  createdAt: string;
  revertedAt: string | null;
  snapshots: SnapshotItem[];
}

export interface ScheduledSale {
  id: string;
  shop: string;
  name: string;
  filter: FilterSpec;
  rule: PriceRule;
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
  plan: string;
  installedAt: string;
  updatedAt: string;
}

export type BillingTier = 'growth' | 'plus' | 'pro';
