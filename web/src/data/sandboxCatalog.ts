import {
  computeOmnibusWindowStats,
  normalizeOmnibusCurrency,
  pruneOmnibusEntries,
} from '../lib/omnibus';
import type {
  AutoDiscount,
  MarginDriftAlert,
  MarginDriftConfig,
  MarketCatalogInfo,
  OmnibusLedgerRecord,
  OmnibusPriceEntry,
  PriceJob,
  ProductVariant,
  ScheduledSale,
  StoreDiscount,
} from '../types';

type Seed = [
  title: string,
  vendor: string,
  productType: string,
  collections: string[],
  tags: string[],
  price: number,
  compareAtPrice: number | null,
  unitCost: number | null,
  variants: string[],
];

const SEEDS: Seed[] = [
  ['Merino Crewneck Knit', 'Everloom Apparel', 'Knitwear', ['Winter Edit', 'Bestsellers'], ['winter-25', 'merino'], 128, null, 46, ['S / Charcoal', 'M / Charcoal', 'L / Oat']],
  ['Waxed Field Jacket', 'Northbound Goods', 'Outerwear', ['Winter Edit', 'Outerwear'], ['winter-25', 'waterproof'], 248, 280, 92, ['M / Olive', 'L / Olive']],
  ['Selvedge Straight Denim', 'Kuroda Mill', 'Denim', ['Core Basics', 'Bestsellers'], ['selvedge', 'core'], 165, null, 58, ['30x32 / Indigo', '32x32 / Indigo']],
  ['Heavyweight Fleece Hoodie', 'Everloom Apparel', 'Fleece', ['Core Basics', 'Lounge'], ['core', 'fleece'], 94, null, 31, ['S / Heather', 'M / Heather', 'L / Ink']],
  ['Linen Camp Collar Shirt', 'Cove Studio', 'Shirting', ['Summer Clearance'], ['clearance', 'linen'], 88, 110, 29, ['M / Sand', 'L / Sage']],
  ['Leather Weekender Duffel', 'Northbound Goods', 'Bags', ['Travel', 'Bestsellers'], ['leather', 'giftable'], 320, null, 118, ['OS / Espresso', 'OS / Saddle']],
  ['Ceramic Pour-Over Dripper', 'Kettler & Co', 'Home', ['Kitchen', 'Gift Shop'], ['ceramic', 'giftable'], 48, null, 14, ['Matte White', 'Speckled Clay']],
  ['Goose-Neck Stovetop Kettle', 'Kettler & Co', 'Home', ['Kitchen', 'Bestsellers'], ['coffee', 'giftable'], 115, 135, 42, ['0.9L / Matte Black', '0.9L / Brushed Steel']],
  ['Ribbed Cashmere Beanie', 'Everloom Apparel', 'Accessories', ['Winter Edit', 'Gift Shop'], ['winter-25', 'cashmere'], 68, null, 24, ['OS / Camel', 'OS / Slate']],
  ['Canvas Chore Coat', 'Kuroda Mill', 'Outerwear', ['Outerwear', 'Core Basics'], ['workwear', 'core'], 178, null, 64, ['M / Ochre', 'L / Navy']],
  ['Ultrasonic Trail Runner', 'Stride Lab', 'Footwear', ['Footwear', 'Performance'], ['running', 'new-arrival'], 154, null, 56, ['US 9 / Chalk', 'US 10 / Chalk', 'US 11 / Obsidian']],
  ['Merino Recovery Sock 3-Pack', 'Stride Lab', 'Accessories', ['Footwear', 'Core Basics'], ['merino', 'bundle'], 42, 48, 11, ['M / Assorted', 'L / Assorted']],
  ['Insulated Hydration Flask', 'Northbound Goods', 'Gear', ['Travel', 'Gift Shop'], ['outdoor', 'clearance'], 38, 46, 12, ['24oz / Pine', '32oz / Graphite']],
  ['Poplin Tailored Trouser', 'Cove Studio', 'Bottoms', ['Core Basics', 'Workwear'], ['tailored', 'core'], 138, null, 45, ['30 / Stone', '32 / Charcoal']],
  ['Woven Leather Belt', 'Kuroda Mill', 'Accessories', ['Core Basics'], ['leather', 'core'], 74, null, 22, ['32 / Cognac', '34 / Black']],
  ['Down Puffer Vest', 'Northbound Goods', 'Outerwear', ['Winter Edit', 'Outerwear'], ['winter-25', 'packable'], 168, null, 61, ['S / Forest', 'M / Forest']],
  ['Brushed Flannel Overshirt', 'Everloom Apparel', 'Shirting', ['Winter Edit', 'Core Basics'], ['winter-25', 'flannel'], 112, 130, 38, ['M / Rust Check', 'L / Charcoal Check']],
  ['Double-Wall Espresso Glasses', 'Kettler & Co', 'Home', ['Kitchen', 'Gift Shop'], ['coffee', 'giftable'], 34, null, 9, ['Set of 2', 'Set of 4']],
  ['Ripstop Commuter Backpack', 'Northbound Goods', 'Bags', ['Travel', 'Performance'], ['waterproof', 'commute'], 146, null, 51, ['22L / Slate', '28L / Black']],
  ['Organic Waffle Bath Towel', 'Cove Studio', 'Home', ['Lounge', 'Gift Shop'], ['organic', 'linen'], 56, null, 18, ['Bath Sheet / Ivory', 'Bath Sheet / Sage']],
  ['Carbon-Plate Tempo Trainer', 'Stride Lab', 'Footwear', ['Footwear', 'Performance'], ['running', 'new-arrival'], 198, null, 74, ['US 9 / Volt', 'US 10 / Volt']],
  ['French Terry Jogger', 'Everloom Apparel', 'Bottoms', ['Lounge', 'Core Basics'], ['fleece', 'core'], 86, null, 28, ['S / Navy', 'M / Navy']],
  ['Sashiko Work Shirt', 'Kuroda Mill', 'Shirting', ['Workwear', 'Bestsellers'], ['workwear', 'selvedge'], 142, null, 49, ['M / Indigo', 'L / Indigo']],
  ['Cast Iron Skillet 10"', 'Kettler & Co', 'Home', ['Kitchen'], ['cookware', 'giftable'], 89, 105, 34, ['10-inch / Seasoned', '12-inch / Seasoned']],
  ['Packable Rain Shell', 'Northbound Goods', 'Outerwear', ['Outerwear', 'Travel'], ['waterproof', 'outdoor'], 188, null, 68, ['M / Cobalt', 'L / Black']],
  ['Cotton Slub Henley', 'Cove Studio', 'Tops', ['Summer Clearance', 'Core Basics'], ['clearance', 'core'], 52, 64, 16, ['M / Ecru', 'L / Olive']],
  ['Merino Compression Calf Sleeve', 'Stride Lab', 'Accessories', ['Performance'], ['running', 'merino'], 36, null, 10, ['S-M / Black', 'L-XL / Black']],
  ['Waxed Canvas Dopp Kit', 'Northbound Goods', 'Bags', ['Travel', 'Gift Shop'], ['leather', 'giftable'], 62, null, 19, ['OS / Field Tan', 'OS / Charcoal']],
  ['Mohair Throw Blanket', 'Cove Studio', 'Home', ['Winter Edit', 'Lounge'], ['winter-25', 'giftable'], 175, null, 69, ['50x70 / Oat', '50x70 / Terracotta']],
  ['Precision Digital Brew Scale', 'Kettler & Co', 'Home', ['Kitchen', 'Bestsellers'], ['coffee', 'new-arrival'], 78, null, 26, ['USB-C / Matte Black', 'USB-C / Silver']],
  ['Suede Chelsea Boot', 'Stride Lab', 'Footwear', ['Footwear', 'Winter Edit'], ['winter-25', 'leather'], 235, 265, 96, ['US 9 / Snuff', 'US 10 / Snuff']],
  ['Heavy Canvas Tote 18oz', 'Kuroda Mill', 'Bags', ['Core Basics', 'Travel'], ['workwear', 'core'], 64, null, 18, ['Natural / Navy', 'Natural / Forest']],
  ['Clearance Wool Overcoat', 'Northbound Goods', 'Outerwear', ['Winter Edit', 'Outerwear'], ['winter-25', 'clearance'], 149, 210, 114, ['M / Charcoal', 'L / Camel']],
  ['Limited Selvedge Raw Jacket', 'Kuroda Mill', 'Denim', ['Winter Edit', 'Outerwear'], ['selvedge', 'winter-25'], 168, 195, 122, ['M / Raw Indigo', 'L / Raw Indigo']],
  ['Artisan Espresso Tamper', 'Kettler & Co', 'Home', ['Kitchen', 'Gift Shop'], ['coffee', 'giftable'], 49, null, 33, ['58mm / Walnut']],
  ['Merino Thermal Base Layer', 'Everloom Apparel', 'Knitwear', ['Winter Edit', 'Core Basics'], ['winter-25', 'merino'], 78, 95, 48, ['S / Onyx', 'M / Onyx']],
  ['Signature Travel Shoe Bag', 'Northbound Goods', 'Bags', ['Travel', 'Gift Shop'], ['travel', 'giftable'], 32, null, null, ['OS / Charcoal']],
];

const THUMB_PALETTES: ReadonlyArray<readonly [bg: string, fg: string, accent: string]> = [
  ['#eef2f6', '#334155', '#cbd5e1'],
  ['#f2f4ec', '#3f4f3c', '#d5dec8'],
  ['#f6f1eb', '#5c4636', '#e4d5c7'],
  ['#eff3f7', '#30475e', '#cad7e3'],
  ['#f5f2f7', '#4b3f5c', '#ddd5e6'],
  ['#f4f3ef', '#4a473f', '#dedbd2'],
];

export function createProductThumbDataUri(productType: string, seedIndex: number): string {
  const [bg, fg, accent] = THUMB_PALETTES[Math.abs(seedIndex) % THUMB_PALETTES.length];
  let glyph: string;
  switch (productType) {
    case 'Knitwear':
    case 'Fleece':
    case 'Shirting':
    case 'Tops':
      glyph = `<path d="M30 34l10-8h16l10 8-5 12-7-4v28H42V42l-7 4-5-12z" fill="${accent}" stroke="${fg}" stroke-width="2.2" stroke-linejoin="round"/><path d="M42 26a6 6 0 0 0 12 0" fill="none" stroke="${fg}" stroke-width="2.2"/>`;
      break;
    case 'Outerwear':
      glyph = `<path d="M28 34l11-9h18l11 9-5 14-7-3v25H40V45l-7 3-5-14z" fill="${accent}" stroke="${fg}" stroke-width="2.2" stroke-linejoin="round"/><line x1="48" y1="25" x2="48" y2="70" stroke="${fg}" stroke-width="2"/>`;
      break;
    case 'Denim':
    case 'Bottoms':
      glyph = `<path d="M35 26h26l3 44H52l-4-24-4 24H32l3-44z" fill="${accent}" stroke="${fg}" stroke-width="2.2" stroke-linejoin="round"/><line x1="35" y1="33" x2="61" y2="33" stroke="${fg}" stroke-width="2"/>`;
      break;
    case 'Bags':
      glyph = `<rect x="28" y="38" width="40" height="29" rx="5" fill="${accent}" stroke="${fg}" stroke-width="2.2"/><path d="M39 38v-5a9 9 0 0 1 18 0v5" fill="none" stroke="${fg}" stroke-width="2.2"/>`;
      break;
    case 'Footwear':
      glyph = `<path d="M25 56c0-5 4-9 9-9h6l8-13 9 9c5 4 13 5 15 11v8H25v-6z" fill="${accent}" stroke="${fg}" stroke-width="2.2" stroke-linejoin="round"/><line x1="25" y1="62" x2="72" y2="62" stroke="${fg}" stroke-width="2.2"/>`;
      break;
    case 'Home':
      glyph = `<path d="M32 42h28v18a8 8 0 0 1-8 8H40a8 8 0 0 1-8-8V42z" fill="${accent}" stroke="${fg}" stroke-width="2.2"/><path d="M60 46h6a5 5 0 0 1 0 10h-6" fill="none" stroke="${fg}" stroke-width="2.2"/><line x1="28" y1="68" x2="64" y2="68" stroke="${fg}" stroke-width="2.2" stroke-linecap="round"/>`;
      break;
    case 'Gear':
      glyph = `<rect x="38" y="30" width="20" height="40" rx="6" fill="${accent}" stroke="${fg}" stroke-width="2.2"/><rect x="42" y="23" width="12" height="7" rx="2" fill="${fg}"/>`;
      break;
    default:
      glyph = `<circle cx="48" cy="48" r="19" fill="${accent}" stroke="${fg}" stroke-width="2.2"/><circle cx="48" cy="48" r="7" fill="${bg}" stroke="${fg}" stroke-width="2"/>`;
      break;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="14" fill="${bg}"/>${glyph}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createSandboxCatalog(): ProductVariant[] {
  const out: ProductVariant[] = [];
  SEEDS.forEach(
    ([title, vendor, productType, collections, tags, price, compareAtPrice, unitCost, variants], pIdx) => {
      const productId = `gid://shopify/Product/${1000 + pIdx}`;
      const handle = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const imageUrl = createProductThumbDataUri(productType, pIdx);
      variants.forEach((variantTitle, vIdx) => {
        out.push({
          id: `gid://shopify/ProductVariant/${5000 + pIdx * 10 + vIdx}`,
          productId,
          handle,
          productTitle: title,
          variantTitle,
          sku: `PP-${101 + pIdx}-${vIdx + 1}`,
          vendor,
          productType,
          collections,
          tags,
          price,
          compareAtPrice,
          unitCost,
          inventoryItemId: `gid://shopify/InventoryItem/${8000 + pIdx * 10 + vIdx}`,
          status: pIdx % 7 === 6 ? 'DRAFT' : 'ACTIVE',
          inventoryQuantity: pIdx === 4 && vIdx === 1 ? 0 : ((pIdx * 7 + vIdx * 13) % 45) + 3,
          imageUrl,
        });
      });
    },
  );
  return out;
}

export function createSeedSchedules(): ScheduledSale[] {
  const now = new Date();
  const start = new Date(now.getTime() + 2 * 3600 * 1000);
  const end = new Date(now.getTime() + 50 * 3600 * 1000);
  return [
    {
      id: 'sale_holiday_seed',
      name: 'Holiday Flash Sale -25%',
      filterSummary: 'Collection: Winter Edit',
      filter: {
        search: '',
        collection: '',
        collections: ['Winter Edit'],
        vendor: '',
        productType: '',
        status: '',
        tag: '',
        tags: [],
        tagMatchMode: 'any',
        excludeTag: '',
        minPrice: '',
        maxPrice: '',
        minInventory: '',
        maxInventory: '',
        minMarginPct: '',
        maxMarginPct: '',
        hasCompareAt: '',
      },
      variantIds: [],
      rule: {
        op: 'decrease_pct',
        value: 25,
        compareAtMode: 'move_current',
        compareAtPct: 25,
        rounding: '99',
        marginFloorPct: 20,
        marginFloorMode: 'clamp',
        unitCostOp: 'keep',
        unitCostValue: 0,
      },
      scheduleType: 'once',
      syncNewProducts: false,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      autoRevert: true,
      status: 'scheduled',
      jobId: null,
      createdAt: now.toISOString(),
    },
  ];
}

export function createSeedJobs(variants: ProductVariant[]): PriceJob[] {
  const now = Date.now();
  const winterTargets = variants
    .filter((v) => v.collections.includes('Winter Edit'))
    .slice(0, 6);
  const bestsellerTargets = variants
    .filter((v) => v.collections.includes('Bestsellers'))
    .slice(0, 5);

  const winterSnapshots = winterTargets.map((v, idx) => {
    const prevPrice = Number((v.price / 0.85).toFixed(2));
    return {
      productId: v.productId,
      variantId: v.id,
      productTitle: v.productTitle,
      variantTitle: v.variantTitle,
      prevPrice,
      newPrice: v.price,
      prevCompareAt: null,
      newCompareAt: prevPrice,
      prevCost: v.unitCost,
      newCost: v.unitCost,
      prevTags: [...v.tags],
      newTags: [...v.tags],
      guardrail: idx === 1 ? ('clamped' as const) : ('none' as const),
    };
  });

  const tagSnapshots = bestsellerTargets.map((v) => {
    const prevTags = v.tags.filter((t) => t !== 'seasonal-promo');
    const newTags = prevTags.includes('seasonal-promo')
      ? prevTags
      : [...prevTags, 'seasonal-promo'];
    return {
      productId: v.productId,
      variantId: v.id,
      productTitle: v.productTitle,
      variantTitle: v.variantTitle,
      prevPrice: v.price,
      newPrice: v.price,
      prevCompareAt: v.compareAtPrice,
      newCompareAt: v.compareAtPrice,
      prevCost: v.unitCost,
      newCost: v.unitCost,
      prevTags,
      newTags,
    };
  });

  const jobs: PriceJob[] = [];
  if (winterSnapshots.length > 0) {
    jobs.push({
      id: 'job_seed_winter_15',
      kind: 'price',
      title: 'Winter Collection -15% (.99 · 25% floor)',
      ruleSummary: '-15% · Move price -> Compare-at · .99 · Min 25% margin (clamp)',
      status: 'applied',
      affectedCount: winterSnapshots.length,
      hasSnapshot: true,
      snapshotCount: winterSnapshots.length,
      createdAt: new Date(now - 6 * 3_600_000).toISOString(),
      revertedAt: null,
      config: {
        filter: { collections: ['Winter Edit'] },
        rule: {
          op: 'decrease_pct',
          value: 15,
          compareAtMode: 'move_current',
          compareAtPct: 25,
          rounding: '99',
          marginFloorPct: 25,
          marginFloorMode: 'clamp',
          unitCostOp: 'keep',
          unitCostValue: 0,
        },
      },
      snapshots: winterSnapshots,
    });
  }
  if (tagSnapshots.length > 0) {
    jobs.push({
      id: 'job_seed_tags_bestseller',
      kind: 'tags',
      title: 'Tag Best Sellers: seasonal-promo',
      ruleSummary: 'Add tags: seasonal-promo',
      status: 'applied',
      affectedCount: tagSnapshots.length,
      hasSnapshot: true,
      snapshotCount: tagSnapshots.length,
      createdAt: new Date(now - 26 * 3_600_000).toISOString(),
      revertedAt: null,
      config: {
        filter: { collection: 'Bestsellers' },
        tagRule: {
          op: 'add',
          tags: ['seasonal-promo'],
          tagsInput: 'seasonal-promo',
          replaceFrom: '',
          replaceTo: '',
        },
      },
      snapshots: tagSnapshots,
    });
  }
  return jobs;
}

export function createSeedMarkets(): MarketCatalogInfo[] {
  return [
    {
      id: 'gid://shopify/MarketCatalog/1',
      title: 'Europe',
      priceListId: 'gid://shopify/PriceList/1',
      currencyCode: 'EUR',
      adjustmentType: 'PERCENTAGE_INCREASE',
      adjustmentValue: 0,
      fixedPrices: {
        'gid://shopify/ProductVariant/5000': {
          variantId: 'gid://shopify/ProductVariant/5000',
          price: 119.99,
          compareAtPrice: null,
          originType: 'FIXED',
        },
        'gid://shopify/ProductVariant/5010': {
          variantId: 'gid://shopify/ProductVariant/5010',
          price: 229.99,
          compareAtPrice: 260,
          originType: 'FIXED',
        },
      },
    },
    {
      id: 'gid://shopify/MarketCatalog/2',
      title: 'United Kingdom',
      priceListId: 'gid://shopify/PriceList/2',
      currencyCode: 'GBP',
      adjustmentType: 'PERCENTAGE_DECREASE',
      adjustmentValue: 20,
      fixedPrices: {},
    },
    {
      id: 'gid://shopify/MarketCatalog/3',
      title: 'Japan',
      priceListId: 'gid://shopify/PriceList/3',
      currencyCode: 'JPY',
      adjustmentType: 'PERCENTAGE_INCREASE',
      adjustmentValue: 10,
      fixedPrices: {},
    },
    {
      id: 'gid://shopify/MarketCatalog/4',
      title: 'Canada',
      priceListId: 'gid://shopify/PriceList/4',
      currencyCode: 'CAD',
      adjustmentType: 'PERCENTAGE_INCREASE',
      adjustmentValue: 35,
      fixedPrices: {},
    },
  ];
}

export function createSeedDiscounts(): AutoDiscount[] {
  const now = Date.now();
  return [
    {
      id: 'gid://shopify/DiscountCodeNode/9003',
      title: 'Welcome 10% Off',
      status: 'ACTIVE',
      valueType: 'percentage',
      value: 10,
      scope: 'all',
      productIds: [],
      productCount: 0,
      startsAt: new Date(now - 5 * 86_400_000).toISOString(),
      endsAt: null,
      combinesWith: {
        productDiscounts: false,
        orderDiscounts: false,
        shippingDiscounts: true,
      },
      summary: '10% off on all products',
      method: 'code',
      category: 'basic',
      code: 'WELCOME10',
      shareUrl: 'https://demo-sandbox.myshopify.com/discount/WELCOME10',
    },
    {
      id: 'gid://shopify/DiscountAutomaticNode/9001',
      title: 'Winter Edit 15% Off',
      status: 'ACTIVE',
      valueType: 'percentage',
      value: 15,
      scope: 'products',
      productIds: [
        'gid://shopify/Product/1000',
        'gid://shopify/Product/1001',
        'gid://shopify/Product/1008',
      ],
      productCount: 3,
      startsAt: new Date(now - 2 * 86_400_000).toISOString(),
      endsAt: null,
      combinesWith: {
        productDiscounts: false,
        orderDiscounts: true,
        shippingDiscounts: true,
      },
      summary: '15% off on 3 product(s)',
      method: 'automatic',
      category: 'basic',
      code: null,
      shareUrl: null,
    },
    {
      id: 'gid://shopify/DiscountAutomaticNode/9002',
      title: 'Storewide $10 Launch Bonus',
      status: 'SCHEDULED',
      valueType: 'amount',
      value: 10,
      scope: 'all',
      productIds: [],
      productCount: 0,
      startsAt: new Date(now + 2 * 86_400_000).toISOString(),
      endsAt: new Date(now + 14 * 86_400_000).toISOString(),
      combinesWith: {
        productDiscounts: false,
        orderDiscounts: false,
        shippingDiscounts: true,
      },
      summary: '$10.00 off each item on all products',
      method: 'automatic',
      category: 'basic',
      code: null,
      shareUrl: null,
    },
  ];
}

export function createSeedStoreDiscounts(): StoreDiscount[] {
  const now = Date.now();
  return [
    {
      id: 'gid://shopify/DiscountAutomaticNode/9101',
      title: 'Weekend Auto 15%',
      code: null,
      kind: 'product',
      type: 'automatic',
      status: 'ACTIVE',
      startsAt: new Date(now - 2 * 86_400_000).toISOString(),
      endsAt: null,
      valueType: 'percentage',
      value: 15,
      valueCurrency: null,
      valueLabel: '15% off',
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      combinesWith: {
        productDiscounts: false,
        orderDiscounts: true,
        shippingDiscounts: true,
      },
    },
    {
      id: 'gid://shopify/DiscountCodeNode/9102',
      title: 'VIP Loyalty 15%',
      code: 'VIP15',
      kind: 'order',
      type: 'code',
      status: 'ACTIVE',
      startsAt: new Date(now - 10 * 86_400_000).toISOString(),
      endsAt: null,
      valueType: 'percentage',
      value: 15,
      valueCurrency: null,
      valueLabel: '15% off',
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      combinesWith: {
        productDiscounts: true,
        orderDiscounts: false,
        shippingDiscounts: true,
      },
    },
    {
      id: 'gid://shopify/DiscountCodeNode/9103',
      title: 'Flash Event 25%',
      code: 'FLASH25',
      kind: 'order',
      type: 'code',
      status: 'ACTIVE',
      startsAt: new Date(now - 86_400_000).toISOString(),
      endsAt: new Date(now + 3 * 86_400_000).toISOString(),
      valueType: 'percentage',
      value: 25,
      valueCurrency: null,
      valueLabel: '25% off',
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      combinesWith: {
        productDiscounts: false,
        orderDiscounts: false,
        shippingDiscounts: false,
      },
    },
    {
      id: 'gid://shopify/DiscountAutomaticNode/9104',
      title: 'FREESHIP',
      code: null,
      kind: 'shipping',
      type: 'automatic',
      status: 'ACTIVE',
      startsAt: new Date(now - 30 * 86_400_000).toISOString(),
      endsAt: null,
      valueType: 'free_shipping',
      value: 0,
      valueCurrency: null,
      valueLabel: 'Free shipping',
      allItems: true,
      productIds: [],
      variantIds: [],
      collectionIds: [],
      combinesWith: {
        productDiscounts: true,
        orderDiscounts: true,
        shippingDiscounts: false,
      },
    },
  ];
}

export function createSeedOmnibusLedger(
  variants: readonly ProductVariant[],
  shop = 'demo-sandbox.myshopify.com',
  currency = 'USD',
  nowMs = Date.now(),
): OmnibusLedgerRecord[] {
  const DAY_MS = 86_400_000;
  const daysAgo = (days: number) => new Date(nowMs - days * DAY_MS).toISOString();
  const normalizedCurrency = normalizeOmnibusCurrency(currency);

  let saleIdx = 0;
  return variants.map((v, idx) => {
    const entries: OmnibusPriceEntry[] = [];
    const onSale = v.compareAtPrice !== null && v.compareAtPrice > v.price;

    if (onSale) {
      const bucket = saleIdx % 5;
      saleIdx += 1;
      if (bucket === 0 || bucket === 1) {
        // Intentional EU Omnibus violation: compare-at price exceeds lowest price offered in last 30d
        const priorDip = Number(Math.max(1, v.price * 0.94).toFixed(2));
        entries.push(
          { price: v.compareAtPrice!, recordedAt: daysAgo(27), source: 'baseline' },
          { price: priorDip, recordedAt: daysAgo(14), source: 'flash_sale' },
          { price: v.price, recordedAt: daysAgo(2), source: 'bulk_edit' },
        );
      } else if (bucket === 2 || bucket === 3) {
        // Compliant sale: compare-at equals 30-day lowest prior price before current reduction
        entries.push(
          { price: v.compareAtPrice!, recordedAt: daysAgo(25), source: 'baseline' },
          { price: v.compareAtPrice!, recordedAt: daysAgo(9), source: 'baseline' },
        );
      } else {
        // Insufficient 30d history: only observation is 38 days old (inside 45d retention, outside 30d window)
        entries.push({ price: v.compareAtPrice!, recordedAt: daysAgo(38), source: 'baseline' });
      }
    } else {
      entries.push({ price: v.price, recordedAt: daysAgo(22 - (idx % 15)), source: 'baseline' });
    }

    const pruned = pruneOmnibusEntries(entries, nowMs);
    const stats = computeOmnibusWindowStats(pruned, nowMs);
    return {
      shop,
      variantId: v.id,
      productId: v.productId,
      currency: normalizedCurrency,
      title: v.productTitle,
      variantTitle: v.variantTitle,
      sku: v.sku,
      lowestPrice30d: stats.lowestPrice30d,
      lowestRecordedAt: stats.lowestRecordedAt,
      latestPrice: v.price,
      latestCompareAtPrice: v.compareAtPrice,
      observationCount: stats.observationCount,
      entries: pruned,
      updatedAt: new Date(nowMs).toISOString(),
    };
  });
}

export function createSeedMarginDriftConfig(): MarginDriftConfig {
  const checkedAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
  return {
    enabled: true,
    minMarginPct: 45,
    feePct: 2.9,
    fixedFee: 0.3,
    shippingCost: 8,
    cadenceHours: 12,
    webhookUrl: null,
    lastCheckedAt: checkedAt,
    lastAlertAt: checkedAt,
  };
}

export function createSeedMarginDriftAlerts(variants: ProductVariant[]): MarginDriftAlert[] {
  const checkedAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const sampleRisks = variants
    .filter((v) => v.unitCost !== null)
    .map((v) => {
      const fee = v.price * 0.029 + 0.3;
      const netProfit = v.price - (v.unitCost ?? 0) - fee - 8;
      const netMarginPct = v.price > 0 ? (netProfit / v.price) * 100 : 0;
      return {
        variantId: v.id,
        title: `${v.productTitle} — ${v.variantTitle}`,
        price: Number(v.price.toFixed(2)),
        netMarginPct: Number(netMarginPct.toFixed(2)),
        netProfit: Number(netProfit.toFixed(2)),
      };
    })
    .filter((r) => r.netMarginPct < 45)
    .sort((a, b) => a.netMarginPct - b.netMarginPct);

  if (sampleRisks.length === 0) return [];
  const lossCount = sampleRisks.filter((r) => r.netProfit < 0).length;
  const worstUnitLoss = sampleRisks.reduce(
    (worst, r) => (r.netProfit < 0 ? Math.max(worst, Math.abs(r.netProfit)) : worst),
    0,
  );
  return [
    {
      id: 'drift_seed_initial',
      checkedAt,
      lossCount,
      belowFloorCount: sampleRisks.length,
      missingCostCount: variants.filter((v) => v.unitCost === null).length,
      worstUnitLoss: Number(worstUnitLoss.toFixed(2)),
      topRisks: sampleRisks.slice(0, 6),
      webhookStatus: 'none',
      acknowledged: false,
    },
  ];
}
