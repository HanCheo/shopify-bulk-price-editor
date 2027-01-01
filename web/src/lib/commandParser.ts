import type { FilterSpec, PriceRule, ProductVariant, TagRule } from '../types';

export interface ParsedCommand {
  filter: Partial<FilterSpec>;
  rule: Partial<PriceRule>;
  tagRule: TagRule | null;
  matchedTokens: string[];
}

export interface UserPricePreset {
  id: string;
  name: string;
  filter: FilterSpec;
  rule: PriceRule;
  tagRule: TagRule | null;
  command?: string;
}

export const MAX_USER_PRESETS = 20;

export const COMMAND_PRESETS: Array<{ label: string; command: string }> = [
  {
    label: 'Winter -20% + 25% margin',
    command: '20% off Winter, round .99, min 25% margin, move compare-at, add tag winter-sale',
  },
  {
    label: 'Footwear +$12 + 30% margin',
    command: 'Increase Footwear +$12, round .95, min 30% margin',
  },
  {
    label: 'Clearance $34.99 (skip <20%)',
    command: 'Set Summer Clearance $34.99, min 20% margin skip, move compare-at, remove tag clearance',
  },
];

export const LIVE_STARTER_PRESETS: Array<{ label: string; command: string }> = [
  {
    label: '-20% · .99 · 25% margin',
    command: '20% off, round .99, min 25% margin, move compare-at',
  },
  {
    label: '+10% · .95 · 30% margin',
    command: 'Increase +10%, round .95, min 30% margin',
  },
];

// shortcut: browser localStorage per shop; move to Firestore if cross-device team sharing is requested
function presetStorageKey(shop: string): string {
  return `inkbevel_price_presets_v1:${shop || 'default'}`;
}

export function loadUserPresets(shop: string): UserPricePreset[] {
  try {
    const raw = localStorage.getItem(presetStorageKey(shop));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is UserPricePreset =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as UserPricePreset).id === 'string' &&
          typeof (item as UserPricePreset).name === 'string' &&
          Boolean((item as UserPricePreset).filter) &&
          Boolean((item as UserPricePreset).rule),
      )
      .slice(0, MAX_USER_PRESETS);
  } catch {
    return [];
  }
}

export function saveUserPresets(shop: string, presets: UserPricePreset[]): void {
  try {
    localStorage.setItem(presetStorageKey(shop), JSON.stringify(presets.slice(0, MAX_USER_PRESETS)));
  } catch {
    // storage quota ignored in private mode
  }
}

export function parseQuickCommand(input: string, variants: ProductVariant[]): ParsedCommand {
  const lower = input.toLowerCase();
  const filter: Partial<FilterSpec> = {};
  const rule: Partial<PriceRule> = {};
  let tagRule: TagRule | null = null;
  const matchedTokens: string[] = [];

  // 1. Price operation (deterministic regex priority)
  const offPct = lower.match(/(?:decrease|drop|cut|-)?\s*(\d+(?:\.\d+)?)\s*%\s*off|-\s*(\d+(?:\.\d+)?)\s*%|decrease\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i);
  const incPct = lower.match(/(?:increase|raise|\+)\s*(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i);
  const decAmt = lower.match(/(?:-\s*\$|\$\s*(\d+(?:\.\d+)?)\s*off|decrease\s+(?:by\s+)?\$)(\d+(?:\.\d+)?)?/i);
  const incAmt = lower.match(/(?:\+|increase\s+(?:by\s+)?)\$\s*(\d+(?:\.\d+)?)/i);
  const setFixed = lower.match(/(?:set|fixed)\s+[^$]*\$\s*(\d+(?:\.\d+)?)/i);

  if (setFixed) {
    rule.op = 'fixed';
    rule.value = Number(setFixed[1]);
    matchedTokens.push(`Set $${rule.value}`);
  } else if (offPct) {
    const num = Number(offPct[1] ?? offPct[2] ?? offPct[3]);
    rule.op = 'decrease_pct';
    rule.value = num;
    matchedTokens.push(`-${num}%`);
  } else if (incPct && !lower.includes(`+${incPct[1]}% compare`)) {
    const num = Number(incPct[1]);
    rule.op = 'increase_pct';
    rule.value = num;
    matchedTokens.push(`+${num}%`);
  } else if (incAmt) {
    const num = Number(incAmt[1]);
    rule.op = 'increase_amt';
    rule.value = num;
    matchedTokens.push(`+$${num}`);
  } else if (decAmt) {
    const numMatch = lower.match(/-\s*\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*off|decrease\s+(?:by\s+)?\$\s*(\d+(?:\.\d+)?)/i);
    const num = Number(numMatch?.[1] ?? numMatch?.[2] ?? numMatch?.[3] ?? 0);
    if (num > 0) {
      rule.op = 'decrease_amt';
      rule.value = num;
      matchedTokens.push(`-$${num}`);
    }
  }

  // 2. Rounding
  if (/(?:round\s+)?\.99\b/.test(lower)) {
    rule.rounding = '99';
    matchedTokens.push('Round .99');
  } else if (/(?:round\s+)?\.95\b/.test(lower)) {
    rule.rounding = '95';
    matchedTokens.push('Round .95');
  } else if (/(?:round\s+)?\.00\b/.test(lower)) {
    rule.rounding = '00';
    matchedTokens.push('Round .00');
  }

  // 3. Margin Floor Guardrail
  const marginMatch = lower.match(/(?:min(?:imum)?|floor)\s*(\d+(?:\.\d+)?)\s*%?(?:\s*margin)?|(\d+(?:\.\d+)?)\s*%\s*margin/i);
  if (marginMatch) {
    const floor = Number(marginMatch[1] ?? marginMatch[2]);
    if (floor > 0 && floor < 99) {
      rule.marginFloorPct = floor;
      rule.marginFloorMode = /\bskip\b/.test(lower) ? 'skip' : 'clamp';
      matchedTokens.push(`Margin >= ${floor}% (${rule.marginFloorMode})`);
    }
  }

  // 4. Compare-at mode
  if (/move\s+compare-?at|strike-?through/.test(lower)) {
    rule.compareAtMode = 'move_current';
    matchedTokens.push('Compare-at <- current');
  } else if (/clear\s+compare-?at/.test(lower)) {
    rule.compareAtMode = 'clear';
    matchedTokens.push('Clear compare-at');
  } else {
    const compPct = lower.match(/compare-?at\s*\+?\s*(\d+(?:\.\d+)?)\s*%/i);
    if (compPct) {
      rule.compareAtMode = 'add_pct';
      rule.compareAtPct = Number(compPct[1]);
      matchedTokens.push(`Compare-at +${rule.compareAtPct}%`);
    }
  }

  // 5. Match collection, vendor, or tag deterministically from catalog values
  const collections = Array.from(new Set(variants.flatMap((v) => v.collections))).sort(
    (a, b) => b.length - a.length,
  );
  for (const col of collections) {
    const colLower = col.toLowerCase();
    const firstWord = colLower.split(' ')[0];
    if (lower.includes(colLower) || (firstWord.length >= 5 && lower.includes(firstWord))) {
      filter.collection = col;
      matchedTokens.push(`Collection: ${col}`);
      break;
    }
  }

  const vendors = Array.from(new Set(variants.map((v) => v.vendor))).sort(
    (a, b) => b.length - a.length,
  );
  for (const vendor of vendors) {
    const vLower = vendor.toLowerCase();
    const firstWord = vLower.split(' ')[0];
    if (lower.includes(vLower) || (firstWord.length >= 5 && lower.includes(firstWord))) {
      filter.vendor = vendor;
      matchedTokens.push(`Vendor: ${vendor}`);
      break;
    }
  }

  // 6. Tag action
  const addTag = input.match(/add\s+tags?\s+([a-z0-9_,-]+)/i);
  const rmTag = input.match(/remove\s+tags?\s+([a-z0-9_,-]+)/i);
  if (addTag) {
    tagRule = { op: 'add', tagsInput: addTag[1].trim(), replaceFrom: '', replaceTo: '' };
    matchedTokens.push(`Add tag: ${addTag[1].trim()}`);
  } else if (rmTag) {
    tagRule = { op: 'remove', tagsInput: rmTag[1].trim(), replaceFrom: '', replaceTo: '' };
    matchedTokens.push(`Remove tag: ${rmTag[1].trim()}`);
  }

  return { filter, rule, tagRule, matchedTokens };
}
