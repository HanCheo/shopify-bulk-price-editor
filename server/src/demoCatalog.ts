import type { ProductVariant } from './types.js';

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
