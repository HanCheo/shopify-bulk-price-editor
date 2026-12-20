import type {
  AutoDiscount,
  MarketCatalogInfo,
  ProductVariant,
  ScheduledSale,
} from '../types';

type Seed = [
  title: string,
  vendor: string,
  productType: string,
  collections: string[],
  tags: string[],
  price: number,
  compareAtPrice: number | null,
  unitCost: number,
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
];

export function createSandboxCatalog(): ProductVariant[] {
  const out: ProductVariant[] = [];
  SEEDS.forEach(
    ([title, vendor, productType, collections, tags, price, compareAtPrice, unitCost, variants], pIdx) => {
      const productId = `gid://shopify/Product/${1000 + pIdx}`;
      variants.forEach((variantTitle, vIdx) => {
        out.push({
          id: `gid://shopify/ProductVariant/${5000 + pIdx * 10 + vIdx}`,
          productId,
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
          status: pIdx % 7 === 6 ? 'DRAFT' : 'ACTIVE',
          inventoryQuantity: pIdx === 4 && vIdx === 1 ? 0 : ((pIdx * 7 + vIdx * 13) % 45) + 3,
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
        collection: 'Winter Edit',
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
    },
  ];
}
