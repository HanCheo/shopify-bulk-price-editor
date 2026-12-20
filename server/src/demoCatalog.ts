import type { AutoDiscount, MarketCatalogInfo, ProductVariant } from './types.js';

export function createDemoCatalog(): ProductVariant[] {
  const seeds: Array<[string, string, string, string[], string[], number, number | null, number, string[]]> = [
    ['Merino Crewneck Knit', 'Everloom Apparel', 'Knitwear', ['Winter Edit', 'Bestsellers'], ['winter-25', 'merino'], 128, null, 46, ['S / Charcoal', 'M / Charcoal', 'L / Oat']],
    ['Waxed Field Jacket', 'Northbound Goods', 'Outerwear', ['Winter Edit', 'Outerwear'], ['winter-25', 'waterproof'], 248, 280, 92, ['M / Olive', 'L / Olive']],
    ['Selvedge Straight Denim', 'Kuroda Mill', 'Denim', ['Core Basics', 'Bestsellers'], ['selvedge', 'core'], 165, null, 58, ['30x32 / Indigo', '32x32 / Indigo', '34x32 / Black']],
    ['Heavyweight Fleece Hoodie', 'Everloom Apparel', 'Fleece', ['Core Basics', 'Lounge'], ['core', 'fleece'], 94, null, 31, ['S / Heather', 'M / Heather', 'L / Ink']],
    ['Linen Camp Collar Shirt', 'Cove Studio', 'Shirting', ['Summer Clearance'], ['clearance', 'linen'], 88, 110, 29, ['M / Sand', 'L / Sage']],
    ['Leather Weekender Duffel', 'Northbound Goods', 'Bags', ['Travel', 'Bestsellers'], ['leather', 'giftable'], 320, null, 118, ['One Size / Espresso', 'One Size / Saddle']],
    ['Ceramic Pour-Over Dripper', 'Kettler & Co', 'Home', ['Kitchen', 'Gift Shop'], ['ceramic', 'giftable'], 48, null, 14, ['Matte White', 'Speckled Clay']],
    ['Goose-Neck Stovetop Kettle', 'Kettler & Co', 'Home', ['Kitchen', 'Bestsellers'], ['coffee', 'giftable'], 115, 135, 42, ['0.9L / Matte Black', '0.9L / Brushed Steel']],
    ['Ribbed Cashmere Beanie', 'Everloom Apparel', 'Accessories', ['Winter Edit', 'Gift Shop'], ['winter-25', 'cashmere'], 68, null, 24, ['OS / Camel', 'OS / Slate']],
    ['Canvas Chore Coat', 'Kuroda Mill', 'Outerwear', ['Outerwear', 'Core Basics'], ['workwear', 'core'], 178, null, 64, ['M / Ochre', 'L / Navy']],
    ['Ultrasonic Trail Runner', 'Stride Lab', 'Footwear', ['Footwear', 'Performance'], ['running', 'new-arrival'], 154, null, 56, ['US 9 / Chalk', 'US 10 / Chalk', 'US 11 / Obsidian']],
    ['Merino Recovery Sock 3-Pack', 'Stride Lab', 'Accessories', ['Footwear', 'Core Basics'], ['merino', 'bundle'], 42, 48, 11, ['M / Assorted', 'L / Assorted']],
    ['Insulated Hydration Flask', 'Northbound Goods', 'Gear', ['Travel', 'Gift Shop'], ['outdoor', 'clearance'], 38, 46, 12, ['24oz / Pine', '32oz / Graphite']],
    ['Poplin Tailored Trouser', 'Cove Studio', 'Bottoms', ['Core Basics', 'Workwear'], ['tailored', 'core'], 138, null, 45, ['30 / Stone', '32 / Charcoal']],
    ['Woven Leather Belt', 'Kuroda Mill', 'Accessories', ['Core Basics'], ['leather', 'core'], 74, null, 22, ['32 / Cognac', '34 / Black']],
  ];

  const out: ProductVariant[] = [];
  seeds.forEach(([title, vendor, productType, collections, tags, price, compareAtPrice, unitCost, variants], pIdx) => {
    const productId = `gid://shopify/Product/${1000 + pIdx}`;
    variants.forEach((variantTitle, vIdx) => {
      const id = `gid://shopify/ProductVariant/${5000 + pIdx * 10 + vIdx}`;
      out.push({
        id,
        productId,
        productTitle: title,
        variantTitle,
        sku: `PP-${100 + pIdx}-${vIdx + 1}`,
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
  });
  return out;
}

export function createDemoMarkets(): MarketCatalogInfo[] {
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

export function createDemoDiscounts(): AutoDiscount[] {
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
