import type { FilterSpec, PriceRule, ProductVariant, TagRule } from '../types';
import type { UiLocale } from './i18n';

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

function parseAmountNumber(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

export function parseQuickCommand(
  input: string,
  variants: ProductVariant[],
  lang: UiLocale = 'en',
): ParsedCommand {
  const ko = lang === 'ko';
  const lower = input.toLowerCase();
  const filter: Partial<FilterSpec> = {};
  const rule: Partial<PriceRule> = {};
  let tagRule: TagRule | null = null;
  const matchedTokens: string[] = [];

  // 1. Price operation (deterministic regex priority, EN + KO + multi-currency)
  const currPrefix = '[\\$₩¥€£]';
  const numPat = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)';

  const setFixed =
    lower.match(new RegExp(`(?:set|fixed)\\s+[^$₩¥€£]*${currPrefix}\\s*${numPat}`, 'i')) ||
    lower.match(new RegExp(`(?:고정가?|정가)\\s*${currPrefix}?\\s*${numPat}\\s*원?`, 'i')) ||
    lower.match(new RegExp(`${currPrefix}?\\s*${numPat}\\s*원?\\s*(?:으로\\s*)?(?:고정|설정)`, 'i'));

  const offPct =
    lower.match(
      /(?:decrease|drop|cut|-)?\s*(\d+(?:\.\d+)?)\s*%\s*(?:off|할인|인하|내림|내려)|-\s*(\d+(?:\.\d+)?)\s*%|decrease\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i,
    );
  const incPct =
    lower.match(/(?:increase|raise|\+)\s*(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i) ||
    lower.match(/(\d+(?:\.\d+)?)\s*%\s*(?:인상|올림|올려|추가)/i);

  const incAmt =
    lower.match(
      new RegExp(
        `(?:\\+\\s*|(?:increase|raise)\\s+(?:[^%$\\n₩¥€£]*?\\s+)?(?:by\\s+)?)${currPrefix}\\s*${numPat}`,
        'i',
      ),
    ) ||
    lower.match(new RegExp(`\\+\\s*${numPat}\\s*원`, 'i')) ||
    lower.match(new RegExp(`${currPrefix}?\\s*${numPat}\\s*원?\\s*(?:인상|올림|올려|추가)`, 'i'));

  const decAmt =
    lower.match(
      new RegExp(
        `-\\s*${currPrefix}\\s*${numPat}|${currPrefix}\\s*${numPat}\\s*(?:off|할인|인하)|(?:decrease|drop|cut)\\s+(?:[^%$\\n₩¥€£]*?\\s+)?(?:by\\s+)?${currPrefix}\\s*${numPat}`,
        'i',
      ),
    ) ||
    lower.match(new RegExp(`-\\s*${numPat}\\s*원`, 'i')) ||
    lower.match(new RegExp(`${currPrefix}?\\s*${numPat}\\s*원\\s*(?:할인|인하|내림|내려)`, 'i'));

  if (setFixed) {
    const val = parseAmountNumber(setFixed[1]);
    if (Number.isFinite(val) && val > 0) {
      rule.op = 'fixed';
      rule.value = val;
      matchedTokens.push(ko ? `고정가 ${val}` : `Set ${val}`);
    }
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
    const num = parseAmountNumber(incAmt[1]);
    if (Number.isFinite(num) && num > 0) {
      rule.op = 'increase_amt';
      rule.value = num;
      matchedTokens.push(`+${num}`);
    }
  } else if (decAmt) {
    const raw = decAmt[1] ?? decAmt[2] ?? decAmt[3];
    const num = raw ? parseAmountNumber(raw) : 0;
    if (Number.isFinite(num) && num > 0) {
      rule.op = 'decrease_amt';
      rule.value = num;
      matchedTokens.push(`-${num}`);
    }
  }

  const useKoLabel = ko || /[가-힣]/.test(lower);

  // 2. Rounding
  if (/(?:round\s+)?\.99\b|끝자리\s*(?:99|900|90)|900\s*원?\s*끝자리/.test(lower)) {
    rule.rounding = '99';
    matchedTokens.push(useKoLabel ? '끝자리 900' : 'Round .99');
  } else if (/(?:round\s+)?\.95\b|끝자리\s*(?:95|500|50)|500\s*원?\s*끝자리/.test(lower)) {
    rule.rounding = '95';
    matchedTokens.push(useKoLabel ? '끝자리 500' : 'Round .95');
  } else if (/(?:round\s+)?\.00\b|정수\s*(?:반올림|단위)|100\s*단위/.test(lower)) {
    rule.rounding = '00';
    matchedTokens.push(useKoLabel ? '100 단위' : 'Round .00');
  } else if (/반올림\s*(?:없음|끄기|해제)|no\s+round(?:ing)?/.test(lower)) {
    rule.rounding = 'none';
    matchedTokens.push(useKoLabel ? '반올림 없음' : 'No rounding');
  }

  // 3. Margin Floor Guardrail (ON or OFF)
  if (/no\s+margin|margin\s*(?:floor\s*)?off|마진\s*(?:하한\s*)?(?:끄기|끔|없음|해제|무시)/.test(lower)) {
    rule.marginFloorPct = null;
    matchedTokens.push(useKoLabel ? '마진 하한 끔' : 'Margin floor OFF');
  } else {
    const marginMatch =
      lower.match(
        /(?:min(?:imum)?|floor)\s*(\d+(?:\.\d+)?)\s*%?(?:\s*margin)?|(\d+(?:\.\d+)?)\s*%\s*margin/i,
      ) ||
      lower.match(/(?:최소\s*)?(?:순?마진\s*(?:하한)?)\s*(\d+(?:\.\d+)?)\s*%?/i) ||
      lower.match(/(\d+(?:\.\d+)?)\s*%\s*(?:최소\s*)?순?마진/i);
    if (marginMatch) {
      const floor = Number(marginMatch[1] ?? marginMatch[2]);
      if (floor > 0 && floor < 99) {
        rule.marginFloorPct = floor;
        rule.marginFloorMode = /\bskip\b|건너뛰|스킵/.test(lower) ? 'skip' : 'clamp';
        matchedTokens.push(
          useKoLabel
            ? `마진 >= ${floor}% (${rule.marginFloorMode === 'skip' ? '제외' : '보정'})`
            : `Margin >= ${floor}% (${rule.marginFloorMode})`,
        );
      }
    }
  }

  // 4. Compare-at mode
  if (/move\s+compare-?at|strike-?through|비교가\s*(?:이동|유지|설정)|정가\s*이동/.test(lower)) {
    rule.compareAtMode = 'move_current';
    matchedTokens.push(useKoLabel ? '비교가 ← 현재가' : 'Compare-at <- current');
  } else if (/clear\s+compare-?at|비교가\s*(?:삭제|제거|초기화)|정가\s*삭제/.test(lower)) {
    rule.compareAtMode = 'clear';
    matchedTokens.push(useKoLabel ? '비교가 삭제' : 'Clear compare-at');
  } else {
    const compPct = lower.match(/(?:compare-?at|비교가)\s*\+?\s*(\d+(?:\.\d+)?)\s*%/i);
    if (compPct) {
      rule.compareAtMode = 'add_pct';
      rule.compareAtPct = Number(compPct[1]);
      matchedTokens.push(
        useKoLabel ? `비교가 +${rule.compareAtPct}%` : `Compare-at +${rule.compareAtPct}%`,
      );
    }
  }

  // 5. Match collection, vendor, or tag deterministically from catalog values
  const collections = Array.from(new Set(variants.flatMap((v) => v.collections)))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const col of collections) {
    const colLower = col.toLowerCase();
    const firstWord = colLower.split(' ')[0];
    if (lower.includes(colLower) || (firstWord.length >= 5 && lower.includes(firstWord))) {
      filter.collection = col;
      matchedTokens.push(useKoLabel ? `컬렉션: ${col}` : `Collection: ${col}`);
      break;
    }
  }

  const vendors = Array.from(new Set(variants.map((v) => v.vendor)))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const vendor of vendors) {
    const vLower = vendor.toLowerCase();
    const firstWord = vLower.split(' ')[0];
    if (lower.includes(vLower) || (firstWord.length >= 5 && lower.includes(firstWord))) {
      filter.vendor = vendor;
      matchedTokens.push(useKoLabel ? `공급업체: ${vendor}` : `Vendor: ${vendor}`);
      break;
    }
  }

  // 6. Tag action (EN + KO)
  const addTag =
    input.match(/add\s+tags?\s+([a-z0-9_가-힣,-]+)/i) ||
    input.match(/태그\s*(?:추가)\s+([a-z0-9_가-힣,-]+)/i) ||
    input.match(/([a-z0-9_가-힣,-]+)\s*태그\s*추가/i);
  const rmTag =
    input.match(/remove\s+tags?\s+([a-z0-9_가-힣,-]+)/i) ||
    input.match(/태그\s*(?:제거|삭제)\s+([a-z0-9_가-힣,-]+)/i) ||
    input.match(/([a-z0-9_가-힣,-]+)\s*태그\s*(?:제거|삭제)/i);
  if (addTag) {
    tagRule = { op: 'add', tagsInput: addTag[1].trim(), replaceFrom: '', replaceTo: '' };
    matchedTokens.push(
      useKoLabel ? `태그 추가: ${addTag[1].trim()}` : `Add tag: ${addTag[1].trim()}`,
    );
  } else if (rmTag) {
    tagRule = { op: 'remove', tagsInput: rmTag[1].trim(), replaceFrom: '', replaceTo: '' };
    matchedTokens.push(
      useKoLabel ? `태그 제거: ${rmTag[1].trim()}` : `Remove tag: ${rmTag[1].trim()}`,
    );
  }

  return { filter, rule, tagRule, matchedTokens };
}
