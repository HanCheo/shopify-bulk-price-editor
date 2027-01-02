import {
  computeFloorPrice,
  getCurrencyDecimals,
  normalizeCompareAt,
  roundMoney,
  roundNonNegativeMoney,
} from './engine.js';
import {
  ValidationError,
  type CsvGuardrailOptions,
  type ProductVariant,
  type SnapshotItem,
} from './types.js';

export const MAX_CSV_BYTES = 4 * 1024 * 1024;
export const MAX_CSV_ROWS = 15_000;

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export interface CsvMatchedRow {
  rowNumber: number;
  matchedBy: 'variant_id' | 'sku' | 'handle';
  changed: boolean;
  changedFields: string[];
  sku: string;
  handle: string;
  snapshot: SnapshotItem;
  compareAtCleared?: boolean;
}

export interface CsvUnmatchedRow {
  rowNumber: number;
  identifier: string;
  reason: string;
}

export interface CsvPreviewResult {
  totalRows: number;
  matchedCount: number;
  changedCount: number;
  unmatchedCount: number;
  clampedCount: number;
  skippedCount: number;
  headers: string[];
  detectedColumns: string[];
  matched: CsvMatchedRow[];
  unmatched: CsvUnmatchedRow[];
  currencyCode: string;
}

export function parseCsv(input: string): ParsedCsv {
  if (typeof input !== 'string') {
    throw new ValidationError('CSV content must be a string.');
  }
  const byteLength = Buffer.byteLength(input, 'utf8');
  if (byteLength > MAX_CSV_BYTES) {
    throw new ValidationError(
      `CSV payload exceeds the ${Math.round(MAX_CSV_BYTES / (1024 * 1024))} MB maximum size.`,
    );
  }
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      if (ch === '\r' && text[i + 1] === '\n') i += 2;
      else i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }

  if (inQuotes) {
    throw new ValidationError('Malformed CSV: unclosed quoted field.');
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  if (rows.length === 0) {
    throw new ValidationError('CSV file is empty.');
  }

  const headers = rows[0].map((h) => h.trim());
  const dataRows = rows.slice(1);
  if (dataRows.length === 0) {
    throw new ValidationError('CSV file contains headers only and no data rows.');
  }
  if (dataRows.length > MAX_CSV_ROWS) {
    throw new ValidationError(
      `CSV contains ${dataRows.length.toLocaleString()} rows, exceeding the maximum of ${MAX_CSV_ROWS.toLocaleString()} rows per import.`,
    );
  }
  return { headers, rows: dataRows };
}

type CanonicalColumn =
  | 'variantId'
  | 'sku'
  | 'handle'
  | 'option1'
  | 'option2'
  | 'option3'
  | 'variantTitle'
  | 'price'
  | 'compareAtPrice'
  | 'unitCost'
  | 'tags'
  | 'title'
  | 'status';

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

const HEADER_ALIASES: Record<string, CanonicalColumn> = {
  'variant id': 'variantId',
  variantid: 'variantId',
  id: 'variantId',
  sku: 'sku',
  'variant sku': 'sku',
  handle: 'handle',
  'product handle': 'handle',
  'option1 value': 'option1',
  option1: 'option1',
  'option 1 value': 'option1',
  'option 1': 'option1',
  'option2 value': 'option2',
  option2: 'option2',
  'option 2 value': 'option2',
  'option 2': 'option2',
  'option3 value': 'option3',
  option3: 'option3',
  'option 3 value': 'option3',
  'option 3': 'option3',
  variant: 'variantTitle',
  'variant title': 'variantTitle',
  price: 'price',
  'variant price': 'price',
  'compare at price': 'compareAtPrice',
  'variant compare at price': 'compareAtPrice',
  'compare at': 'compareAtPrice',
  'cost per item': 'unitCost',
  cost: 'unitCost',
  'unit cost': 'unitCost',
  'variant cost': 'unitCost',
  tags: 'tags',
  'product tags': 'tags',
  title: 'title',
  'product title': 'title',
  status: 'status',
  'product status': 'status',
};

function parseNumberCell(raw: string): number | null {
  const cleaned = raw.trim().replace(/^[$€£¥₩]\s*/, '').replace(/,/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function parseTagsCell(raw: string): string[] {
  const sep = !raw.includes(',') && raw.includes(';') ? ';' : ',';
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(sep)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(trimmed);
    }
  }
  return out;
}

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function normalizeVariantTitle(raw: string): string {
  return raw
    .split('/')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .join(' / ');
}

function tagsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function clampToCurrencyCeil(floorPrice: number, currencyCode: string): number {
  const factor = 10 ** getCurrencyDecimals(currencyCode);
  return roundMoney(Math.ceil((floorPrice - 1e-9) * factor) / factor, currencyCode);
}

export function previewCsvImport(
  variants: ProductVariant[],
  csvText: string,
  guardrailOpts: CsvGuardrailOptions = {},
  currencyCode = 'USD',
  maxRowsCap?: number,
): CsvPreviewResult {
  const parsed = parseCsv(csvText);
  if (maxRowsCap !== undefined && parsed.rows.length > maxRowsCap) {
    throw new ValidationError(
      `CSV contains ${parsed.rows.length.toLocaleString()} rows, exceeding the maximum allowed (${maxRowsCap.toLocaleString()}).`,
    );
  }

  const colIndex = new Map<CanonicalColumn, number>();
  for (let i = 0; i < parsed.headers.length; i++) {
    const key = HEADER_ALIASES[normalizeHeaderKey(parsed.headers[i])];
    if (key && !colIndex.has(key)) {
      colIndex.set(key, i);
    }
  }

  if (!colIndex.has('variantId') && !colIndex.has('sku') && !colIndex.has('handle')) {
    throw new ValidationError(
      'CSV must include at least one identifier column: Variant ID, SKU, or Handle.',
    );
  }

  const updateColumns: CanonicalColumn[] = [
    'price',
    'compareAtPrice',
    'unitCost',
    'tags',
    'title',
    'status',
  ];
  const detectedUpdateCols = updateColumns.filter((c) => colIndex.has(c));
  if (detectedUpdateCols.length === 0) {
    throw new ValidationError(
      'CSV must include at least one update column: Price, Compare At Price, Cost per item, Tags, Title, or Status.',
    );
  }

  // Build fast lookup tables
  const byVariantId = new Map<string, ProductVariant>();
  const bySku = new Map<string, ProductVariant[]>();
  const byHandle = new Map<string, ProductVariant[]>();

  for (const v of variants) {
    byVariantId.set(v.id.toLowerCase(), v);
    const numericId = v.id.split('/').pop();
    if (numericId) byVariantId.set(numericId.toLowerCase(), v);

    const skuKey = v.sku.trim().toLowerCase();
    if (skuKey) {
      const list = bySku.get(skuKey);
      if (list) list.push(v);
      else bySku.set(skuKey, [v]);
    }

    const handleKey = (v.handle?.trim() || slugifyTitle(v.productTitle)).toLowerCase();
    if (handleKey) {
      const list = byHandle.get(handleKey);
      if (list) list.push(v);
      else byHandle.set(handleKey, [v]);
    }
  }

  const cell = (row: string[], col: CanonicalColumn): string => {
    const idx = colIndex.get(col);
    if (idx === undefined || idx >= row.length) return '';
    return row[idx].trim();
  };

  const marginFloorPct =
    guardrailOpts.marginFloorPct !== undefined &&
    guardrailOpts.marginFloorPct !== null &&
    Number.isFinite(guardrailOpts.marginFloorPct) &&
    guardrailOpts.marginFloorPct > 0
      ? guardrailOpts.marginFloorPct
      : null;
  const marginFloorMode = guardrailOpts.marginFloorMode ?? 'clamp';
  const feePct = Number.isFinite(guardrailOpts.paymentFeePct)
    ? Math.max(0, Math.min(95, Number(guardrailOpts.paymentFeePct)))
    : 0;

  const seenVariantIds = new Set<string>();
  const matched: CsvMatchedRow[] = [];
  const unmatched: CsvUnmatchedRow[] = [];
  let clampedCount = 0;
  let skippedCount = 0;

  for (let idx = 0; idx < parsed.rows.length; idx++) {
    const row = parsed.rows[idx];
    const rowNumber = idx + 2; // 1-indexed including header row
    const rawVariantId = cell(row, 'variantId');
    const rawSku = cell(row, 'sku');
    const rawHandle = cell(row, 'handle');
    const identifier = rawVariantId || rawSku || rawHandle || `Row ${rowNumber}`;

    let target: ProductVariant | null = null;
    let matchedBy: 'variant_id' | 'sku' | 'handle' = 'variant_id';
    let matchError: string | null = null;

    if (rawVariantId) {
      const found = byVariantId.get(rawVariantId.toLowerCase());
      if (found) {
        target = found;
        matchedBy = 'variant_id';
      } else {
        matchError = `Variant ID "${rawVariantId}" not found`;
      }
    }

    if (!target && rawSku) {
      const list = bySku.get(rawSku.toLowerCase()) ?? [];
      if (list.length === 1) {
        target = list[0];
        matchedBy = 'sku';
        matchError = null;
      } else if (list.length > 1) {
        matchError = `Ambiguous SKU "${rawSku}" (${list.length} variants); use Variant ID`;
      } else if (!matchError) {
        matchError = `SKU "${rawSku}" not found`;
      }
    }

    if (!target && rawHandle) {
      const list = byHandle.get(rawHandle.toLowerCase()) ?? [];
      if (list.length === 0) {
        if (!matchError) matchError = `Handle "${rawHandle}" not found`;
      } else {
        const optParts = [
          cell(row, 'option1'),
          cell(row, 'option2'),
          cell(row, 'option3'),
        ].filter(Boolean);
        const explicitVariantTitle = cell(row, 'variantTitle');
        const desiredOption = explicitVariantTitle
          ? normalizeVariantTitle(explicitVariantTitle)
          : optParts.length > 0
            ? normalizeVariantTitle(optParts.join(' / '))
            : '';

        if (desiredOption) {
          const optMatch = list.find(
            (v) => normalizeVariantTitle(v.variantTitle) === desiredOption,
          );
          if (optMatch) {
            target = optMatch;
            matchedBy = 'handle';
            matchError = null;
          } else {
            matchError = `Option "${explicitVariantTitle || optParts.join(' / ')}" not found on handle "${rawHandle}"`;
          }
        } else if (list.length === 1) {
          target = list[0];
          matchedBy = 'handle';
          matchError = null;
        } else {
          matchError = `Handle "${rawHandle}" has ${list.length} variants; specify Variant ID, SKU, or Option1 Value`;
        }
      }
    }

    if (!target) {
      unmatched.push({
        rowNumber,
        identifier,
        reason: matchError ?? 'Missing identifier (Variant ID, SKU, or Handle)',
      });
      continue;
    }

    if (seenVariantIds.has(target.id)) {
      unmatched.push({
        rowNumber,
        identifier,
        reason: `Duplicate row for variant ${target.sku || target.variantTitle}`,
      });
      continue;
    }
    seenVariantIds.add(target.id);

    // Parse update columns
    let newPrice = target.price;
    let priceProvided = false;
    const rawPrice = cell(row, 'price');
    if (rawPrice !== '') {
      const n = parseNumberCell(rawPrice);
      if (n === null || Number.isNaN(n) || n <= 0) {
        unmatched.push({ rowNumber, identifier, reason: `Invalid Price "${rawPrice}"` });
        continue;
      }
      newPrice = roundMoney(n, currencyCode);
      priceProvided = true;
    }

    let newCost = target.unitCost;
    const rawCost = cell(row, 'unitCost');
    if (rawCost !== '') {
      const n = parseNumberCell(rawCost);
      if (n === null || Number.isNaN(n) || n < 0) {
        unmatched.push({ rowNumber, identifier, reason: `Invalid Cost per item "${rawCost}"` });
        continue;
      }
      newCost = roundNonNegativeMoney(n, currencyCode);
    }

    let candidateCompareAt = target.compareAtPrice;
    let compareAtExplicit = false;
    const rawCompareAt = cell(row, 'compareAtPrice');
    if (rawCompareAt !== '') {
      compareAtExplicit = true;
      if (/^(clear|none|null|-)$/i.test(rawCompareAt)) {
        candidateCompareAt = null;
      } else {
        const n = parseNumberCell(rawCompareAt);
        if (n === null || Number.isNaN(n) || n < 0) {
          unmatched.push({
            rowNumber,
            identifier,
            reason: `Invalid Compare At Price "${rawCompareAt}"`,
          });
          continue;
        }
        candidateCompareAt = n === 0 ? null : roundMoney(n, currencyCode);
      }
    }

    let newTags = target.tags;
    const rawTags = cell(row, 'tags');
    if (rawTags !== '') {
      newTags = parseTagsCell(rawTags);
    }

    let newTitle: string | undefined;
    const rawTitle = cell(row, 'title');
    if (rawTitle !== '') {
      newTitle = rawTitle;
    }

    let newStatus: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | undefined;
    const rawStatus = cell(row, 'status');
    if (rawStatus !== '') {
      const upper = rawStatus.toUpperCase();
      if (upper !== 'ACTIVE' && upper !== 'DRAFT' && upper !== 'ARCHIVED') {
        unmatched.push({
          rowNumber,
          identifier,
          reason: `Invalid Status "${rawStatus}" (expected ACTIVE, DRAFT, or ARCHIVED)`,
        });
        continue;
      }
      newStatus = upper;
    }

    // Apply optional net-margin floor guardrail on rows where price or cost is present
    let guardrail: SnapshotItem['guardrail'] = 'none';
    const unclampedPrice = newPrice;
    if (marginFloorPct !== null && (priceProvided || newCost !== target.unitCost)) {
      const impossibleFloor = newCost !== null && marginFloorPct + feePct >= 99;
      if (impossibleFloor) {
        newPrice = target.price;
        guardrail = 'skipped';
        skippedCount += 1;
      } else {
        const floorPrice = computeFloorPrice(newCost, marginFloorPct, guardrailOpts, currencyCode);
        if (floorPrice !== null && newPrice < floorPrice) {
          if (marginFloorMode === 'skip') {
            newPrice = target.price;
            guardrail = 'skipped';
            skippedCount += 1;
          } else {
            newPrice = clampToCurrencyCeil(floorPrice, currencyCode);
            guardrail = 'clamped';
            clampedCount += 1;
          }
        }
      }
    }

    if (guardrail === 'skipped') {
      newPrice = target.price;
      candidateCompareAt = target.compareAtPrice;
      newCost = target.unitCost;
      newTags = target.tags;
      newTitle = undefined;
      newStatus = undefined;
      compareAtExplicit = false;
    }

    // Enforce compareAt > price invariant using shared normalizeCompareAt (skipped rows keep existing values untouched)
    const newCompareAt =
      guardrail === 'skipped'
        ? target.compareAtPrice
        : normalizeCompareAt(
            candidateCompareAt,
            newPrice,
            'keep',
            'none',
            currencyCode,
          );
    const compareAtCleared =
      guardrail !== 'skipped' &&
      (compareAtExplicit || target.compareAtPrice !== null) &&
      candidateCompareAt !== null &&
      newCompareAt === null;

    const changedFields: string[] = [];
    if (newPrice !== target.price) changedFields.push('price');
    if (newCompareAt !== target.compareAtPrice) changedFields.push('compareAtPrice');
    if (newCost !== target.unitCost) changedFields.push('unitCost');
    if (!tagsEqual(target.tags, newTags)) changedFields.push('tags');
    if (newTitle !== undefined && newTitle !== target.productTitle) changedFields.push('title');
    if (newStatus !== undefined && newStatus !== (target.status ?? 'ACTIVE')) {
      changedFields.push('status');
    }

    const snapshot: SnapshotItem = {
      productId: target.productId,
      variantId: target.id,
      productTitle: target.productTitle,
      variantTitle: target.variantTitle,
      prevPrice: target.price,
      newPrice,
      unclampedPrice,
      guardrail,
      prevCompareAt: target.compareAtPrice,
      newCompareAt,
      prevCost: target.unitCost,
      newCost,
      prevTags: target.tags,
      newTags,
      inventoryItemId: target.inventoryItemId,
      ...(newTitle !== undefined && newTitle !== target.productTitle
        ? { prevTitle: target.productTitle, newTitle }
        : {}),
      ...(newStatus !== undefined && newStatus !== (target.status ?? 'ACTIVE')
        ? { prevStatus: target.status ?? 'ACTIVE', newStatus }
        : {}),
    };

    matched.push({
      rowNumber,
      matchedBy,
      changed: changedFields.length > 0,
      changedFields,
      sku: target.sku,
      handle: target.handle || slugifyTitle(target.productTitle),
      snapshot,
      compareAtCleared,
    });
  }

  return {
    totalRows: parsed.rows.length,
    matchedCount: matched.length,
    changedCount: matched.filter((m) => m.changed).length,
    unmatchedCount: unmatched.length,
    clampedCount,
    skippedCount,
    headers: parsed.headers,
    detectedColumns: detectedUpdateCols,
    matched,
    unmatched,
    currencyCode,
  };
}
