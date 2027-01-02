import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../lib/i18n';
import { evaluateVariantWithDiscounts } from '../lib/marginAuditEngine';
import { checkOmnibusItems } from '../lib/omnibus';
import {
  calcMarginPct,
  clampToCharmFloor,
  computePriceChange,
  downloadCsv,
  filterVariants,
  formatMoney,
  getCharmRoundingOptions,
  getFilterCollections,
  hasNetCosts,
  isZeroDecimalCurrency,
  normalizeCompareAt,
  summarizeFilter,
  summarizePriceRule,
  summarizeTagRule,
} from '../lib/priceEngine';
import {
  loadUserPresets,
  MAX_USER_PRESETS,
  saveUserPresets,
  type UserPricePreset,
} from '../lib/rulePresets';
import { fetchMarginAuditDiscounts } from '../lib/storeClient';
import type {
  CollectionMembershipMap,
  FilterSpec,
  JobRuleConfig,
  LoadedEditorDraft,
  OmnibusEvaluation,
  OmnibusLedgerResponse,
  PlanLimits,
  PriceJob,
  PriceRule,
  ProductVariant,
  StoreDiscount,
  TagRule,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisSelect,
  PolarisTextField,
  ProductThumb,
} from './PolarisPrimitives';
import { ProductHistoryModal, type ProductHistoryTarget } from './ProductHistoryModal';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  shop: string;
  variants: ProductVariant[];
  jobs: PriceJob[];
  omnibusLedger?: OmnibusLedgerResponse;
  currencyCode: string;
  limits: PlanLimits;
  monthlyVariantCount: number;
  busy: boolean;
  loadedDraft?: LoadedEditorDraft | null;
  onApply: (
    title: string,
    targets: ProductVariant[],
    rule: PriceRule,
    tagRule?: TagRule | null,
    configFilter?: FilterSpec,
  ) => Promise<void>;
  onLoadJobConfig?: (source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) => void;
  onOpenOmnibus?: () => void;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

const DEFAULT_RULE: PriceRule = {
  op: 'decrease_pct',
  value: 20,
  compareAtMode: 'move_current',
  compareAtPct: 25,
  rounding: '99',
  marginFloorPct: 25,
  marginFloorMode: 'clamp',
  includeDiscountStacking: false,
  paymentFeePct: 0,
  paymentFeeFixed: 0,
  shippingCost: 0,
  unitCostOp: 'keep',
  unitCostValue: 0,
};

const DEFAULT_COMPANION_TAG_RULE: TagRule = {
  op: 'add',
  tagsInput: '',
  replaceFrom: '',
  replaceTo: '',
};

function sanitizeFilterForPreset(filter: FilterSpec): Partial<FilterSpec> {
  const out: Partial<FilterSpec> = {};
  if (filter.search) out.search = filter.search;
  const activeCollections = getFilterCollections(filter);
  if (activeCollections.length > 0) {
    out.collections = activeCollections;
    if (activeCollections.length === 1) out.collection = activeCollections[0];
  }
  if (filter.vendor) out.vendor = filter.vendor;
  if (filter.productType) out.productType = filter.productType;
  if (filter.status) out.status = filter.status;
  if (filter.tag) out.tag = filter.tag;
  if (filter.tags.length > 0) {
    out.tags = [...filter.tags];
    out.tagMatchMode = filter.tagMatchMode;
  }
  if (filter.excludeTag) out.excludeTag = filter.excludeTag;
  if (filter.minPrice) out.minPrice = filter.minPrice;
  if (filter.maxPrice) out.maxPrice = filter.maxPrice;
  if (filter.minInventory) out.minInventory = filter.minInventory;
  if (filter.maxInventory) out.maxInventory = filter.maxInventory;
  if (filter.minMarginPct) out.minMarginPct = filter.minMarginPct;
  if (filter.maxMarginPct) out.maxMarginPct = filter.maxMarginPct;
  if (filter.hasCompareAt) out.hasCompareAt = filter.hasCompareAt;
  return out;
}

export function PriceEditorView({
  shop,
  variants,
  jobs,
  omnibusLedger,
  currencyCode,
  limits,
  monthlyVariantCount,
  busy,
  loadedDraft,
  onApply,
  onLoadJobConfig,
  onOpenOmnibus,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<PriceRule>(DEFAULT_RULE);
  const [marginFloorEnabled, setMarginFloorEnabled] = useState(
    DEFAULT_RULE.marginFloorPct !== null && DEFAULT_RULE.marginFloorPct > 0,
  );
  const [marginFloorInput, setMarginFloorInput] = useState(
    DEFAULT_RULE.marginFloorPct !== null && DEFAULT_RULE.marginFloorPct > 0
      ? String(DEFAULT_RULE.marginFloorPct)
      : '',
  );
  const [feePctInput, setFeePctInput] = useState(
    DEFAULT_RULE.paymentFeePct ? String(DEFAULT_RULE.paymentFeePct) : '',
  );
  const [feeFixedInput, setFeeFixedInput] = useState(
    DEFAULT_RULE.paymentFeeFixed ? String(DEFAULT_RULE.paymentFeeFixed) : '',
  );
  const [shipCostInput, setShipCostInput] = useState(
    DEFAULT_RULE.shippingCost ? String(DEFAULT_RULE.shippingCost) : '',
  );
  const [lastMarginFloorPct, setLastMarginFloorPct] = useState(25);
  const [companionTagRule, setCompanionTagRule] = useState<TagRule | null>(null);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [sortBy, setSortBy] = useState<
    | 'default'
    | 'price_asc'
    | 'price_desc'
    | 'new_price_asc'
    | 'new_price_desc'
    | 'margin_asc'
    | 'margin_desc'
  >('default');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [historyProduct, setHistoryProduct] = useState<ProductHistoryTarget | null>(null);
  const [storeDiscounts, setStoreDiscounts] = useState<StoreDiscount[]>([]);
  const [collectionMembership, setCollectionMembership] = useState<CollectionMembershipMap>({
    byCollectionId: {},
    titleByCollectionId: {},
  });
  const [loadingDiscounts, setLoadingDiscounts] = useState(false);
  const [discountsLoaded, setDiscountsLoaded] = useState(false);
  const [omnibusCheckEnabled, setOmnibusCheckEnabled] = useState(true);

  // Lightweight saved rule presets
  const [presets, setPresets] = useState<UserPricePreset[]>(() => loadUserPresets(shop));
  const [presetName, setPresetName] = useState('');
  const appliedDraftNonceRef = useRef<number | null>(null);

  useEffect(() => {
    setPresets(loadUserPresets(shop));
  }, [shop]);

  useEffect(() => {
    if (!rule.includeDiscountStacking || discountsLoaded) return;
    let cancelled = false;
    setLoadingDiscounts(true);
    void fetchMarginAuditDiscounts(false)
      .then((res) => {
        if (cancelled) return;
        setStoreDiscounts(res.discounts);
        setCollectionMembership(res.collectionMembership);
        setDiscountsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setDiscountsLoaded(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingDiscounts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rule.includeDiscountStacking, discountsLoaded]);

  function applyConfigToEditor(cfg: JobRuleConfig, title?: string) {
    if (cfg.filter) {
      const normalizedCollections = getFilterCollections(cfg.filter);
      setFilter({
        ...EMPTY_FILTER,
        ...cfg.filter,
        collection: '',
        collections: normalizedCollections,
        tags: cfg.filter.tags ?? [],
      });
    } else {
      setFilter(EMPTY_FILTER);
    }
    if (cfg.rule) {
      const nextRule: PriceRule = { ...DEFAULT_RULE, ...cfg.rule };
      setRule(nextRule);
      const hasFloor = nextRule.marginFloorPct !== null && nextRule.marginFloorPct > 0;
      setMarginFloorEnabled(hasFloor);
      setMarginFloorInput(hasFloor ? String(nextRule.marginFloorPct) : '');
      setFeePctInput(nextRule.paymentFeePct ? String(nextRule.paymentFeePct) : '');
      setFeeFixedInput(nextRule.paymentFeeFixed ? String(nextRule.paymentFeeFixed) : '');
      setShipCostInput(nextRule.shippingCost ? String(nextRule.shippingCost) : '');
      if (hasFloor && nextRule.marginFloorPct) {
        setLastMarginFloorPct(nextRule.marginFloorPct);
      }
    }
    if (cfg.tagRule) {
      setCompanionTagRule({
        op: cfg.tagRule.op,
        tagsInput:
          cfg.tagRule.tagsInput ??
          (Array.isArray(cfg.tagRule.tags) ? cfg.tagRule.tags.join(', ') : ''),
        replaceFrom: cfg.tagRule.replaceFrom ?? '',
        replaceTo: cfg.tagRule.replaceTo ?? '',
      });
    } else {
      setCompanionTagRule(null);
    }
    if (title !== undefined) {
      setJobTitle(title);
    }
    setSelectedIds(new Set());
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  useEffect(() => {
    if (!loadedDraft || loadedDraft.kind === 'tags') return;
    if (appliedDraftNonceRef.current === loadedDraft.nonce) return;
    appliedDraftNonceRef.current = loadedDraft.nonce;
    applyConfigToEditor(loadedDraft.config, loadedDraft.title ?? '');
  }, [loadedDraft]);

  const recentPriceJobs = useMemo(
    () =>
      jobs
        .filter((j) => (j.kind === 'price' || j.kind === 'flash_sale') && Boolean(j.config))
        .slice(0, 6),
    [jobs],
  );

  function handleSavePreset() {
    const trimmed = presetName.trim() || summarizePriceRule(rule, currencyCode, lang);
    const next: UserPricePreset[] = [
      {
        id: `preset_${Date.now().toString(36)}`,
        name: trimmed.slice(0, 60),
        filter: sanitizeFilterForPreset(filter),
        rule: { ...rule },
        tagRule: companionTagRule ? { ...companionTagRule } : null,
      },
      ...presets.filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase()),
    ].slice(0, MAX_USER_PRESETS);
    setPresets(next);
    saveUserPresets(shop, next);
    setPresetName('');
  }

  function handleDeletePreset(id: string) {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    saveUserPresets(shop, next);
  }

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const selectedInFilter = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : []),
    [filtered, selectedIds],
  );
  const activeTargets = selectedInFilter.length > 0 ? selectedInFilter : filtered;

  const netCosts = useMemo(
    () => ({
      paymentFeePct: rule.paymentFeePct ?? 0,
      paymentFeeFixed: rule.paymentFeeFixed ?? 0,
      shippingCost: rule.shippingCost ?? 0,
    }),
    [rule.paymentFeePct, rule.paymentFeeFixed, rule.shippingCost],
  );
  const netActive = hasNetCosts(netCosts);
  const isUsd = currencyCode.toUpperCase() === 'USD';
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';
  const roundingOptions = useMemo(
    () => getCharmRoundingOptions(currencyCode, lang),
    [currencyCode, lang, t],
  );
  const invalidNetFloor =
    rule.marginFloorPct !== null &&
    rule.marginFloorPct > 0 &&
    rule.marginFloorPct + (rule.paymentFeePct ?? 0) >= 99;
  const costEditorBlocked = rule.unitCostOp !== 'keep' && !limits.allowCostEditor;
  const exceedsJobCap = activeTargets.length > limits.maxVariantsPerJob;
  const exceedsMonthlyCap =
    limits.monthlyVariantLimit !== null &&
    activeTargets.length > 0 &&
    monthlyVariantCount + 1 > limits.monthlyVariantLimit;

  const {
    previews,
    negativeMarginCount,
    protectedCount,
    profitProtected,
    missingCostCount,
  } = useMemo(() => {
    const stackingActive = Boolean(rule.includeDiscountStacking) && storeDiscounts.length > 0;
    const items = filtered.map((v) => {
      let diff = computePriceChange(v, rule, currencyCode);
      let mAfter = calcMarginPct(diff.newPrice, diff.newCost, netCosts);
      let stackedDiscountTotal = 0;

      if (stackingActive) {
        const unclamped = diff.unclampedPrice ?? diff.newPrice;
        const evalAssumptions = {
          feePct: netCosts.paymentFeePct,
          fixedFee: netCosts.paymentFeeFixed + netCosts.shippingCost,
          shippingCost: 0,
          minMarginPct: rule.marginFloorPct ?? 0,
          includeScheduled: false,
          rounding: 'none' as const,
        };
        if (marginFloorEnabled && diff.newCost !== null && !invalidNetFloor) {
          const floorEval = evaluateVariantWithDiscounts(
            v,
            storeDiscounts,
            evalAssumptions,
            currencyCode,
            collectionMembership,
            unclamped,
            diff.newCost,
          );
          if (floorEval.recommendedSafePrice === null) {
            diff = {
              ...diff,
              newPrice: v.price,
              newCompareAt: v.compareAtPrice,
              newCost: v.unitCost,
              guardrail: 'skipped',
            };
          } else if (unclamped < floorEval.recommendedSafePrice - 1e-6) {
            if (rule.marginFloorMode === 'skip') {
              diff = {
                ...diff,
                newPrice: v.price,
                newCompareAt: v.compareAtPrice,
                newCost: v.unitCost,
                guardrail: 'skipped',
              };
            } else {
              const clampedPrice = clampToCharmFloor(
                floorEval.recommendedSafePrice,
                rule.rounding,
                currencyCode,
              );
              const rawCompareAt =
                rule.compareAtMode === 'move_current'
                  ? v.price > clampedPrice
                    ? v.price
                    : v.compareAtPrice
                  : rule.compareAtMode === 'clear'
                    ? null
                    : rule.compareAtMode === 'add_pct'
                      ? clampToCharmFloor(
                          clampedPrice * (1 + (rule.compareAtPct || 25) / 100),
                          rule.rounding,
                          currencyCode,
                        )
                      : v.compareAtPrice;
              diff = {
                ...diff,
                newPrice: clampedPrice,
                newCompareAt: normalizeCompareAt(
                  rawCompareAt,
                  clampedPrice,
                  rule.compareAtMode,
                  rule.rounding,
                  currencyCode,
                ),
                guardrail: 'clamped',
              };
            }
          }
        }
        const postEval = evaluateVariantWithDiscounts(
          v,
          storeDiscounts,
          evalAssumptions,
          currencyCode,
          collectionMembership,
          diff.newPrice,
          diff.newCost,
        );
        mAfter = postEval.netMarginPct;
        stackedDiscountTotal = postEval.stackedDiscountTotal;
      }

      return { variant: v, diff, mAfter, stackedDiscountTotal };
    });
    let neg = 0;
    let prot = 0;
    let saved = 0;
    let missingCost = 0;
    for (const { variant, diff, mAfter } of items) {
      if (selectedIds.size > 0 && !selectedIds.has(variant.id)) continue;
      if (diff.newCost === null) missingCost++;
      if (mAfter !== null && mAfter < 0) neg++;
      if (diff.guardrail === 'clamped' || diff.guardrail === 'skipped') {
        prot++;
        if (diff.unclampedPrice !== undefined && diff.newPrice > diff.unclampedPrice) {
          saved += diff.newPrice - diff.unclampedPrice;
        }
      }
    }
    return {
      previews: items,
      negativeMarginCount: neg,
      protectedCount: prot,
      profitProtected: saved,
      missingCostCount: missingCost,
    };
  }, [
    filtered,
    selectedIds,
    rule,
    netCosts,
    currencyCode,
    storeDiscounts,
    collectionMembership,
    marginFloorEnabled,
    invalidNetFloor,
  ]);

  const { omnibusByVariantId, omnibusViolationCount } = useMemo(() => {
    if (!omnibusCheckEnabled || !omnibusLedger || omnibusLedger.records.length === 0) {
      return {
        omnibusByVariantId: new Map<string, OmnibusEvaluation>(),
        omnibusViolationCount: 0,
      };
    }
    const targetPreviews =
      selectedIds.size > 0
        ? previews.filter(({ variant }) => selectedIds.has(variant.id))
        : previews;
    const checked = checkOmnibusItems(
      targetPreviews.map(({ variant, diff }) => ({
        variantId: variant.id,
        price: diff.newPrice,
        compareAtPrice: diff.newCompareAt,
        currency: currencyCode,
      })),
      omnibusLedger.records,
      currencyCode,
    );
    return {
      omnibusByVariantId: new Map(checked.results.map((r) => [r.variantId, r])),
      omnibusViolationCount: checked.violationCount,
    };
  }, [omnibusCheckEnabled, omnibusLedger, previews, selectedIds, currencyCode]);

  const sortedPreviews = useMemo(() => {
    if (sortBy === 'default') return previews;
    const copy = [...previews];
    copy.sort((a, b) => {
      if (sortBy === 'price_asc') return a.diff.prevPrice - b.diff.prevPrice;
      if (sortBy === 'price_desc') return b.diff.prevPrice - a.diff.prevPrice;
      if (sortBy === 'new_price_asc') return a.diff.newPrice - b.diff.newPrice;
      if (sortBy === 'new_price_desc') return b.diff.newPrice - a.diff.newPrice;
      const ma = a.mAfter ?? Number.NEGATIVE_INFINITY;
      const mb = b.mAfter ?? Number.NEGATIVE_INFINITY;
      if (sortBy === 'margin_asc') return ma - mb;
      return mb - ma;
    });
    return copy;
  }, [previews, sortBy]);

  const visiblePreviews = sortedPreviews.slice(0, visibleCount);
  const remainingCount = Math.max(0, sortedPreviews.length - visiblePreviews.length);

  function handleExportPreviewCsv() {
    const targetRows =
      selectedIds.size > 0
        ? sortedPreviews.filter(({ variant }) => selectedIds.has(variant.id))
        : sortedPreviews;
    downloadCsv(
      `inkbevel-bulk-editor-preview-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Product',
        'Variant',
        'SKU',
        'Vendor',
        'Current Price',
        'Unit Cost',
        'New Price',
        'Delta',
        'Compare-At',
        netActive ? 'Net Margin %' : 'Margin %',
        'Guardrail',
      ],
      targetRows.map(({ variant, diff, mAfter }) => [
        variant.productTitle,
        variant.variantTitle,
        variant.sku,
        variant.vendor,
        diff.prevPrice,
        diff.newCost ?? '',
        diff.newPrice,
        Number((diff.newPrice - diff.prevPrice).toFixed(2)),
        diff.newCompareAt ?? '',
        mAfter !== null ? Number(mAfter.toFixed(1)) : '',
        diff.guardrail ?? 'none',
      ]),
    );
  }

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
    const nextIds = new Set(filterVariants(variants, next).map((v) => v.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const pruned = new Set<string>();
      for (const id of prev) {
        if (nextIds.has(id)) pruned.add(id);
      }
      return pruned.size === prev.size ? prev : pruned;
    });
  }

  const selectedVisibleCount = visiblePreviews.filter(({ variant }) =>
    selectedIds.has(variant.id),
  ).length;
  const allVisibleSelected =
    visiblePreviews.length > 0 && selectedVisibleCount === visiblePreviews.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  const canApply =
    !busy &&
    activeTargets.length > 0 &&
    !exceedsJobCap &&
    !exceedsMonthlyCap &&
    !costEditorBlocked &&
    !invalidNetFloor;

  return (
    <s-stack direction="block" gap="base">
      <div className="ink-split">
        <div className="ink-split-panel">
          <s-section accessibilityLabel={t('Pricing rule configuration', '가격 규칙 설정')}>
            <div className="form-stack">
              <div className="table-toolbar-row">
                <s-heading>{t('Pricing Rule', '가격 규칙')}</s-heading>
                <s-button
                  id="price-presets-trigger"
                  variant="secondary"
                  icon="clock-list"
                  commandFor="price-presets-popover"
                  command="--toggle"
                >
                  {t('Presets & Recent', '프리셋 · 최근 규칙')}
                </s-button>
                <s-popover id="price-presets-popover" inlineSize="320px">
                  <s-box padding="base">
                    <div className="form-stack">
                      <s-text type="strong">
                        {t('Save current filter & rule', '현재 필터·규칙 저장')}
                      </s-text>
                      <div className="table-toolbar-row">
                        <div style={{ flex: 1 }}>
                          <PolarisTextField
                            id="preset-save-name"
                            label={t('Preset name', '프리셋 이름')}
                            labelHidden
                            placeholder={t('e.g. Footwear -20%', '예: 신발류 -20%')}
                            value={presetName}
                            onChange={setPresetName}
                            onEnter={handleSavePreset}
                          />
                        </div>
                        <s-button
                          variant="primary"
                          icon="save"
                          disabled={(presets.length >= MAX_USER_PRESETS && !presetName.trim()) || undefined}
                          onClick={handleSavePreset}
                        >
                          {t('Save', '저장')}
                        </s-button>
                      </div>

                      {presets.length > 0 && (
                        <>
                          <s-divider />
                          <s-text type="strong">
                            {t(`Saved presets (${presets.length}/${MAX_USER_PRESETS})`, `저장된 프리셋 (${presets.length}/${MAX_USER_PRESETS})`)}
                          </s-text>
                          <s-stack direction="block" gap="small-200">
                            {presets.map((preset) => (
                              <div key={preset.id} className="table-toolbar-row">
                                <s-button
                                  variant="tertiary"
                                  commandFor="price-presets-popover"
                                  command="--hide"
                                  onClick={() =>
                                    applyConfigToEditor(
                                      {
                                        filter: preset.filter,
                                        rule: preset.rule,
                                        tagRule: preset.tagRule ?? null,
                                      },
                                      preset.name,
                                    )
                                  }
                                >
                                  {preset.name}
                                </s-button>
                                <s-button
                                  variant="tertiary"
                                  tone="critical"
                                  icon="delete"
                                  accessibilityLabel={t(`Delete ${preset.name}`, `${preset.name} 삭제`)}
                                  onClick={() => handleDeletePreset(preset.id)}
                                />
                              </div>
                            ))}
                          </s-stack>
                        </>
                      )}

                      {recentPriceJobs.length > 0 && (
                        <>
                          <s-divider />
                          <s-text type="strong">
                            {t('Load recent edit', '최근 작업 불러오기')}
                          </s-text>
                          <s-stack direction="block" gap="small-200">
                            {recentPriceJobs.map((job) => (
                              <s-button
                                key={job.id}
                                variant="tertiary"
                                inlineSize="fill"
                                commandFor="price-presets-popover"
                                command="--hide"
                                onClick={() => {
                                  if (job.config) {
                                    applyConfigToEditor(job.config, job.title);
                                  }
                                }}
                              >
                                {job.title}
                              </s-button>
                            ))}
                          </s-stack>
                        </>
                      )}
                    </div>
                  </s-box>
                </s-popover>
              </div>

              <PolarisTextField
                id="rule-title"
                label={t('Job label (optional)', '작업 이름 (선택)')}
                placeholder={t('e.g. Winter Clearance -20%', '예: 시즌 할인 -20%')}
                value={jobTitle}
                onChange={setJobTitle}
              />

              <SearchableSelect
                id="rule-op"
                label={t('Price operation', '가격 변경 방식')}
                value={rule.op}
                options={[
                  { value: 'keep', label: t('Keep current price', '현재 가격 유지') },
                  { value: 'decrease_pct', label: t('Decrease by %', '정률 인하 (%)') },
                  { value: 'increase_pct', label: t('Increase by %', '정률 인상 (%)') },
                  { value: 'decrease_amt', label: t('Decrease by amount', '정액 인하') },
                  { value: 'increase_amt', label: t('Increase by amount', '정액 인상') },
                  { value: 'fixed', label: t('Set fixed price', '고정 가격 지정') },
                ]}
                onChange={(op) => setRule({ ...rule, op: op as PriceRule['op'] })}
              />

              {rule.op !== 'keep' && (
                <PolarisNumberField
                  id="rule-val"
                  label={
                    rule.op.endsWith('_pct')
                      ? t('Percentage (%)', '비율 (%)')
                      : t(`Amount (${currencyCode})`, `금액 (${currencyCode})`)
                  }
                  min={0}
                  step={rule.op.endsWith('_pct') ? 0.1 : amountStep}
                  value={String(rule.value)}
                  onChange={(val) => setRule({ ...rule, value: val === '' ? 0 : Number(val) })}
                />
              )}

              <SearchableSelect
                id="rule-compare"
                label={t('Compare-at strike-through', '비교 가격 (취소선)')}
                value={rule.compareAtMode}
                options={[
                  { value: 'keep', label: t('Keep existing compare-at', '기존 비교 가격 유지') },
                  {
                    value: 'move_current',
                    label: t('Move current price to Compare-at', '현재 가격을 비교 가격으로 이동'),
                  },
                  {
                    value: 'add_pct',
                    label: t('Set Compare-at +X% above new price', '새 가격 기준 +X%로 비교 가격 설정'),
                  },
                  { value: 'clear', label: t('Clear Compare-at price', '비교 가격 지우기') },
                ]}
                onChange={(compareAtMode) =>
                  setRule({ ...rule, compareAtMode: compareAtMode as PriceRule['compareAtMode'] })
                }
              />

              {rule.compareAtMode === 'add_pct' && (
                <PolarisNumberField
                  id="rule-compare-pct"
                  label={t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                  min={1}
                  value={String(rule.compareAtPct)}
                  onChange={(val) =>
                    setRule({ ...rule, compareAtPct: val === '' ? 0 : Number(val) })
                  }
                />
              )}

              <SearchableSelect
                id="rule-round"
                label={t('Charm rounding', '끝자리 반올림')}
                disabled={rule.op === 'keep'}
                value={rule.rounding}
                options={roundingOptions}
                onChange={(rounding) =>
                  setRule({ ...rule, rounding: rounding as PriceRule['rounding'] })
                }
              />

              <s-divider />

              <s-stack direction="block" gap="small">
                <PolarisCheckbox
                  label={
                    netActive
                      ? t('Margin floor guardrail (min net margin %)', '마진 하한 가드레일 (최소 순마진율 %)')
                      : t('Margin floor guardrail (min margin %)', '마진 하한 가드레일 (최소 마진율 %)')
                  }
                  checked={marginFloorEnabled}
                  onChange={(checked) => {
                    if (checked) {
                      const restored = lastMarginFloorPct > 0 ? lastMarginFloorPct : 25;
                      setMarginFloorEnabled(true);
                      setMarginFloorInput(String(restored));
                      setRule({
                        ...rule,
                        marginFloorPct: restored,
                      });
                    } else {
                      if (rule.marginFloorPct && rule.marginFloorPct > 0) {
                        setLastMarginFloorPct(rule.marginFloorPct);
                      }
                      setMarginFloorEnabled(false);
                      setRule({ ...rule, marginFloorPct: null });
                    }
                  }}
                />

                {marginFloorEnabled && (
                  <div className="form-grid-2">
                    <PolarisNumberField
                      id="rule-margin-floor"
                      label={t('Min margin %', '최소 마진 %')}
                      labelHidden
                      min={1}
                      max={95}
                      value={marginFloorInput}
                      onChange={(val) => {
                        setMarginFloorInput(val);
                        const trimmed = val.trim();
                        const num = trimmed === '' ? NaN : Number(trimmed);
                        if (Number.isFinite(num) && num > 0) {
                          setLastMarginFloorPct(num);
                          setRule((prev) => ({ ...prev, marginFloorPct: num }));
                        } else {
                          setRule((prev) => ({ ...prev, marginFloorPct: null }));
                        }
                      }}
                    />
                    <SearchableSelect
                      id="rule-margin-mode"
                      label={t('Guardrail mode', '가드레일 방식')}
                      labelHidden
                      value={rule.marginFloorMode}
                      options={[
                        { value: 'clamp', label: t('Clamp to floor', '하한선에 고정') },
                        { value: 'skip', label: t('Skip SKU', 'SKU 건너뛰기') },
                      ]}
                      onChange={(marginFloorMode) =>
                        setRule({
                          ...rule,
                          marginFloorMode: marginFloorMode as PriceRule['marginFloorMode'],
                        })
                      }
                    />
                  </div>
                )}

                <PolarisCheckbox
                  id="rule-discount-stacking"
                  label={t(
                    'Include active store discounts (worst-case stacking)',
                    '활성 스토어 할인 중첩 반영 (최악 조건)',
                  )}
                  checked={Boolean(rule.includeDiscountStacking)}
                  onChange={(checked) =>
                    setRule({ ...rule, includeDiscountStacking: checked })
                  }
                />

                {rule.includeDiscountStacking && (
                  <s-text color="subdued">
                    {loadingDiscounts
                      ? t('Loading active store discounts…', '활성 스토어 할인 불러오는 중…')
                      : storeDiscounts.length > 0
                        ? t(
                            `${storeDiscounts.length} active store discount(s) factored into preview margin & floor clamping.`,
                            `활성 스토어 할인 ${storeDiscounts.length}개를 미리보기 마진과 하한 보호에 반영 중입니다.`,
                          )
                        : t(
                            'No active store discounts found; preview uses base prices.',
                            '활성 스토어 할인이 없어 기본 판매가 기준으로 계산합니다.',
                          )}
                  </s-text>
                )}

                <s-box padding="small" background="subdued" borderRadius="base" border="base">
                  <div className="form-stack">
                    <div className="table-toolbar-row">
                      <s-text color="subdued">
                        {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                      </s-text>
                      <s-stack direction="inline" gap="small-200">
                        {isUsd && (
                          <s-press-button
                            variant="secondary"
                            pressed={
                              (rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3) ||
                              undefined
                            }
                            onClick={() => {
                              setFeePctInput('2.9');
                              setFeeFixedInput('0.30');
                              setRule({ ...rule, paymentFeePct: 2.9, paymentFeeFixed: 0.3 });
                            }}
                          >
                            Shopify 2.9%+$0.30
                          </s-press-button>
                        )}
                        {(netActive || feePctInput || feeFixedInput || shipCostInput) && (
                          <s-button
                            variant="tertiary"
                            onClick={() => {
                              setFeePctInput('');
                              setFeeFixedInput('');
                              setShipCostInput('');
                              setRule({
                                ...rule,
                                paymentFeePct: 0,
                                paymentFeeFixed: 0,
                                shippingCost: 0,
                              });
                            }}
                          >
                            {t('Clear', '초기화')}
                          </s-button>
                        )}
                      </s-stack>
                    </div>

                    <div className="form-grid-3">
                      <PolarisNumberField
                        id="rule-fee-pct"
                        label={t('Fee %', '수수료 %')}
                        min={0}
                        max={95}
                        step={0.1}
                        placeholder="0"
                        value={feePctInput}
                        onChange={(val) => {
                          setFeePctInput(val);
                          const num = val.trim() === '' ? 0 : Number(val);
                          setRule((prev) => ({
                            ...prev,
                            paymentFeePct: Number.isFinite(num) ? Math.max(0, num) : 0,
                          }));
                        }}
                      />
                      <PolarisNumberField
                        id="rule-fee-fixed"
                        label={t('Fixed fee', '고정비')}
                        min={0}
                        step={amountStep}
                        placeholder={amountPlaceholder}
                        value={feeFixedInput}
                        onChange={(val) => {
                          setFeeFixedInput(val);
                          const num = val.trim() === '' ? 0 : Number(val);
                          setRule((prev) => ({
                            ...prev,
                            paymentFeeFixed: Number.isFinite(num) ? Math.max(0, num) : 0,
                          }));
                        }}
                      />
                      <PolarisNumberField
                        id="rule-ship-cost"
                        label={t('Shipping', '배송비')}
                        min={0}
                        step={amountStep}
                        placeholder={amountPlaceholder}
                        value={shipCostInput}
                        onChange={(val) => {
                          setShipCostInput(val);
                          const num = val.trim() === '' ? 0 : Number(val);
                          setRule((prev) => ({
                            ...prev,
                            shippingCost: Number.isFinite(num) ? Math.max(0, num) : 0,
                          }));
                        }}
                      />
                    </div>

                    {invalidNetFloor && (
                      <s-text tone="critical">
                        {t(
                          'Margin % + payment fee % must stay under 99%.',
                          '최소 마진 %와 결제 수수료 %의 합은 99% 미만이어야 합니다.',
                        )}
                      </s-text>
                    )}
                  </div>
                </s-box>
              </s-stack>

              <s-divider />

              <s-stack direction="block" gap="small-200">
                <PolarisCheckbox
                  label={t(
                    'EU Omnibus 30d reference-price check',
                    'EU Omnibus 30일 기준가 준수 확인',
                  )}
                  checked={omnibusCheckEnabled}
                  onChange={setOmnibusCheckEnabled}
                />
                {omnibusCheckEnabled && (
                  <s-text color="subdued">
                    {omnibusLedger && omnibusLedger.records.length > 0
                      ? t(
                          'Flags proposed compare-at prices exceeding the 30-day lowest price before apply.',
                          '적용 전 제안 비교가가 30일 최저가를 초과하는 옵션을 미리 경고합니다.',
                        )
                      : t(
                          'Capture a baseline in the EU Omnibus tab to enable 30-day lowest-price checks.',
                          'EU 30일 최저가 탭에서 기준가를 캡처하면 30일 최저가 검증이 활성화됩니다.',
                        )}
                  </s-text>
                )}
              </s-stack>

              <s-divider />

              <s-stack direction="block" gap="small-200">
                <div className="table-toolbar-row">
                  <s-text>{t('Unit cost update (optional)', '원가 일괄 수정 (선택)')}</s-text>
                  {!limits.allowCostEditor && (
                    <s-button variant="tertiary" onClick={onOpenPlans}>
                      {t('Scale plan', 'Scale 플랜')}
                    </s-button>
                  )}
                </div>
                <div className={rule.unitCostOp !== 'keep' ? 'form-grid-2' : undefined}>
                  <SearchableSelect
                    id="rule-cost-op"
                    label={t('Unit cost update', '원가 일괄 수정')}
                    labelHidden
                    value={rule.unitCostOp}
                    options={[
                      { value: 'keep', label: t('Keep cost', '원가 유지') },
                      { value: 'set', label: t('Set fixed cost', '고정 원가 지정') },
                      { value: 'adjust_pct', label: t('Adjust %', '비율 조정 (%)') },
                    ]}
                    onChange={(unitCostOp) =>
                      setRule({ ...rule, unitCostOp: unitCostOp as PriceRule['unitCostOp'] })
                    }
                  />
                  {rule.unitCostOp !== 'keep' && (
                    <PolarisNumberField
                      id="rule-cost-val"
                      label={t('Unit cost value', '원가 값')}
                      labelHidden
                      step={rule.unitCostOp === 'adjust_pct' ? 0.1 : amountStep}
                      value={String(rule.unitCostValue ?? 0)}
                      onChange={(val) =>
                        setRule({ ...rule, unitCostValue: val === '' ? 0 : Number(val) })
                      }
                    />
                  )}
                </div>
                {costEditorBlocked && (
                  <s-text tone="critical">
                    {t(
                      'Bulk unit cost editing requires Inkbevel Bulk Editor Scale.',
                      '원가 일괄 수정은 Inkbevel Bulk Editor Scale 플랜에서 사용할 수 있습니다.',
                    )}
                  </s-text>
                )}
              </s-stack>

              <s-stack direction="block" gap="small-200">
                <PolarisCheckbox
                  label={t('Also update product tags', '상품 태그도 함께 수정')}
                  checked={limits.maxSnapshotJobs > 1 && companionTagRule !== null}
                  disabled={limits.maxSnapshotJobs <= 1}
                  onChange={(checked) => {
                    if (limits.maxSnapshotJobs <= 1) return;
                    setCompanionTagRule(checked ? { ...DEFAULT_COMPANION_TAG_RULE } : null);
                  }}
                />
                {limits.maxSnapshotJobs <= 1 ? (
                  <s-text color="subdued">
                    {t(
                      'Combined price + tag edits require Growth or higher (Free keeps 1 snapshot; use Bulk Tag Editor separately).',
                      '가격·태그 동시 수정은 Growth 이상 플랜에서 지원됩니다 (무료 플랜은 스냅샷 1개 보관 — 대량 태그 편집 탭을 별도로 이용하세요).',
                    )}
                  </s-text>
                ) : (
                  companionTagRule && (
                    <div className="form-stack">
                      <SearchableSelect
                        id="companion-tag-op"
                        label={t('Companion tag op', '동시 태그 작업')}
                        labelHidden
                        value={companionTagRule.op}
                        options={[
                          { value: 'add', label: t('Add tags', '태그 추가') },
                          { value: 'remove', label: t('Remove tags', '태그 삭제') },
                          { value: 'replace', label: t('Replace tag', '태그 치환') },
                        ]}
                        onChange={(op) =>
                          setCompanionTagRule({ ...companionTagRule, op: op as TagRule['op'] })
                        }
                      />
                      {companionTagRule.op === 'replace' ? (
                        <div className="form-grid-2">
                          <PolarisTextField
                            id="companion-tag-from"
                            label={t('From', '기존 태그')}
                            value={companionTagRule.replaceFrom}
                            onChange={(replaceFrom) =>
                              setCompanionTagRule({ ...companionTagRule, replaceFrom })
                            }
                          />
                          <PolarisTextField
                            id="companion-tag-to"
                            label={t('To', '새 태그')}
                            value={companionTagRule.replaceTo}
                            onChange={(replaceTo) =>
                              setCompanionTagRule({ ...companionTagRule, replaceTo })
                            }
                          />
                        </div>
                      ) : (
                        <PolarisTextField
                          id="companion-tag-input"
                          label={t('Tags (comma-separated)', '태그 (쉼표 구분)')}
                          labelHidden
                          placeholder="winter-sale, promo"
                          value={companionTagRule.tagsInput}
                          onChange={(tagsInput) =>
                            setCompanionTagRule({ ...companionTagRule, tagsInput })
                          }
                        />
                      )}
                    </div>
                  )
                )}
              </s-stack>

              {(exceedsJobCap || exceedsMonthlyCap) && (
                <PolarisBanner
                  tone="warning"
                  action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                >
                  <s-paragraph>
                    {exceedsJobCap
                      ? t(
                          `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${activeTargets.length.toLocaleString()} selected).`,
                          `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString()}개 옵션까지 적용할 수 있습니다 (현재 ${activeTargets.length.toLocaleString()}개 선택됨).`,
                        )
                      : t(
                          `Monthly edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit}). Upgrade for unlimited monthly edits.`,
                          `월간 수정 한도에 도달했습니다 (${monthlyVariantCount}/${limits.monthlyVariantLimit}). 업그레이드하여 무제한으로 수정하세요.`,
                        )}
                  </s-paragraph>
                </PolarisBanner>
              )}

              <s-button
                variant="primary"
                inlineSize="fill"
                icon="check"
                loading={busy || undefined}
                disabled={!canApply || undefined}
                onClick={() => setConfirmOpen(true)}
              >
                {t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
              </s-button>
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-section
            padding="none"
            accessibilityLabel={t('Bulk price preview table', '대량 가격 미리보기 테이블')}
          >
            <s-table variant="auto">
              <div slot="filters">
                <FilterBar
                  embedded
                  hideSelectAll
                  variants={variants}
                  filtered={filtered}
                  selectedIds={selectedIds}
                  filter={filter}
                  onChange={handleFilterChange}
                  onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
                  onClearSelection={() => setSelectedIds(new Set())}
                />

                <div className="table-meta-bar">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {summarizePriceRule(rule, currencyCode, lang)} ·{' '}
                      {t(`${activeTargets.length} target variants`, `대상 옵션 ${activeTargets.length}개`)}
                    </s-text>
                    {protectedCount > 0 && (
                      <s-badge tone="success" icon="shield-check-mark">
                        {t(
                          `${protectedCount} protected (+${formatMoney(profitProtected, currencyCode)}/u)`,
                          `${protectedCount}건 보호 (+${formatMoney(profitProtected, currencyCode)}/개)`,
                        )}
                      </s-badge>
                    )}
                    {negativeMarginCount > 0 && (
                      <s-badge tone="critical" icon="alert-triangle">
                        {t(`${negativeMarginCount} negative margin`, `역마진 ${negativeMarginCount}건`)}
                      </s-badge>
                    )}
                    {omnibusCheckEnabled && omnibusViolationCount > 0 && (
                      <s-badge tone="critical" icon="alert-triangle">
                        {t(
                          `${omnibusViolationCount} EU Omnibus violation(s)`,
                          `EU Omnibus 위반 ${omnibusViolationCount}건`,
                        )}
                      </s-badge>
                    )}
                    {companionTagRule &&
                      (companionTagRule.tagsInput.trim() || companionTagRule.replaceFrom.trim()) && (
                        <s-badge tone="info" icon="hashtag">
                          {summarizeTagRule(companionTagRule, lang)}
                        </s-badge>
                      )}
                  </s-stack>

                  <s-stack direction="inline" gap="small" alignItems="center">
                    <div style={{ width: 175 }}>
                      <PolarisSelect
                        id="preview-sort"
                        label={t('Sort preview', '미리보기 정렬')}
                        labelHidden
                        value={sortBy}
                        options={[
                          { value: 'default', label: t('Sort: Default', '정렬: 기본순') },
                          { value: 'price_asc', label: t('Current price ↑', '현재가 낮은순') },
                          { value: 'price_desc', label: t('Current price ↓', '현재가 높은순') },
                          { value: 'new_price_asc', label: t('New price ↑', '변경가 낮은순') },
                          { value: 'new_price_desc', label: t('New price ↓', '변경가 높은순') },
                          { value: 'margin_asc', label: t('Margin % ↑', '마진율 낮은순') },
                          { value: 'margin_desc', label: t('Margin % ↓', '마진율 높은순') },
                        ]}
                        onChange={(val) => setSortBy(val as typeof sortBy)}
                      />
                    </div>
                    <s-button
                      variant="secondary"
                      icon="export"
                      disabled={sortedPreviews.length === 0 || undefined}
                      onClick={handleExportPreviewCsv}
                    >
                      {t('Export CSV', 'CSV')}
                    </s-button>
                  </s-stack>
                </div>

                {marginFloorEnabled && missingCostCount > 0 && (
                  <s-box padding="small">
                    <PolarisBanner tone="warning">
                      <s-paragraph>
                        {t(
                          `${missingCostCount} of ${activeTargets.length} target variants have no unit cost in Shopify. Margin floor protection applies only to variants with a unit cost.`,
                          `대상 옵션 ${activeTargets.length}개 중 ${missingCostCount}개에 Shopify 원가가 입력되어 있지 않아 마진 하한 가드레일이 적용되지 않습니다.`,
                        )}
                      </s-paragraph>
                    </PolarisBanner>
                  </s-box>
                )}

                {omnibusCheckEnabled && omnibusViolationCount > 0 && (
                  <s-box padding="small">
                    <PolarisBanner
                      tone="critical"
                      action={
                        onOpenOmnibus
                          ? {
                              content: t('Review EU Omnibus Ledger', 'EU 30일 최저가 보기'),
                              onAction: onOpenOmnibus,
                            }
                          : undefined
                      }
                    >
                      <s-paragraph>
                        {t(
                          `EU Omnibus Article 6a alert: ${omnibusViolationCount} target variant(s) have a proposed compare-at price above their 30-day lowest price. Lower compare-at to the 30-day low or clear compare-at before announcing a discount.`,
                          `EU Omnibus 제6a조 경고: 대상 옵션 ${omnibusViolationCount}개의 제안 비교가가 30일 최저가를 초과합니다. 할인 고지 전에 비교가를 30일 최저가 이하로 조정하거나 비교가를 지워주세요.`,
                        )}
                      </s-paragraph>
                    </PolarisBanner>
                  </s-box>
                )}
              </div>

              {previews.length === 0 ? (
                <s-table-body>
                  <s-table-row>
                    <s-table-cell>
                      <s-box padding="large">
                        <s-stack direction="block" gap="small-200" alignItems="center">
                          <s-heading>
                            {t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}
                          </s-heading>
                          <s-paragraph color="subdued">
                            {t(
                              'Clear or widen a filter above to preview price changes.',
                              '위 필터를 초기화하거나 범위를 넓혀 변경 미리보기를 확인하세요.',
                            )}
                          </s-paragraph>
                        </s-stack>
                      </s-box>
                    </s-table-cell>
                  </s-table-row>
                </s-table-body>
              ) : (
                <>
                  <s-table-header-row>
                    <s-table-header>
                      <PolarisCheckbox
                        label={t('Select all visible variants', '표시된 옵션 전체 선택')}
                        labelHidden
                        checked={allVisibleSelected}
                        indeterminate={someVisibleSelected}
                        onChange={(checked) =>
                          setSelectedIds(checked ? new Set(filtered.map((v) => v.id)) : new Set())
                        }
                      />
                    </s-table-header>
                    <s-table-header listSlot="primary">
                      {t('Product / Variant', '상품 / 옵션')}
                    </s-table-header>
                    <s-table-header format="currency">{t('Current', '현재가')}</s-table-header>
                    <s-table-header format="currency">{t('Unit Cost', '원가')}</s-table-header>
                    <s-table-header format="currency">{t('New Price', '변경가')}</s-table-header>
                    <s-table-header format="numeric">{t('Delta', '변동')}</s-table-header>
                    <s-table-header format="currency">{t('Compare-At', '비교 가격')}</s-table-header>
                    <s-table-header format="numeric">
                      {rule.includeDiscountStacking
                        ? t('Stacked Margin %', '중첩 후 마진 %')
                        : netActive
                          ? t('Net Margin %', '순마진율 %')
                          : t('Margin %', '마진율 %')}
                    </s-table-header>
                    <s-table-header>{t('Guardrail', '가드레일')}</s-table-header>
                    <s-table-header>{t('History', '이력')}</s-table-header>
                  </s-table-header-row>

                  <s-table-body>
                    {visiblePreviews.map(({ variant, diff, mAfter, stackedDiscountTotal }) => {
                      const delta = diff.newPrice - diff.prevPrice;
                      const deltaPct = diff.prevPrice > 0 ? (delta / diff.prevPrice) * 100 : 0;
                      const isNeg = mAfter !== null && mAfter < 0;
                      const isBelowFloor =
                        rule.marginFloorPct !== null &&
                        mAfter !== null &&
                        mAfter < rule.marginFloorPct;

                      return (
                        <s-table-row key={variant.id}>
                          <s-table-cell>
                            <PolarisCheckbox
                              label={t(
                                `Select ${variant.productTitle} ${variant.variantTitle}`,
                                `${variant.productTitle} ${variant.variantTitle} 선택`,
                              )}
                              labelHidden
                              checked={selectedIds.has(variant.id)}
                              onChange={(checked) => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (checked) next.add(variant.id);
                                  else next.delete(variant.id);
                                  return next;
                                });
                              }}
                            />
                          </s-table-cell>

                          <s-table-cell>
                            <div className="product-cell">
                              <ProductThumb src={variant.imageUrl} alt={variant.productTitle} />
                              <div className="product-cell-text">
                                <s-text type="strong">{variant.productTitle}</s-text>
                                <s-text color="subdued">
                                  {variant.variantTitle}
                                  {variant.sku ? ` · ${variant.sku}` : ''}
                                  {variant.vendor ? ` · ${variant.vendor}` : ''}
                                </s-text>
                              </div>
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text fontVariantNumeric="tabular-nums">
                              {formatMoney(diff.prevPrice, currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              color={diff.newCost === null ? 'subdued' : 'base'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {diff.newCost !== null
                                ? diff.prevCost !== diff.newCost && diff.prevCost !== null
                                  ? `${formatMoney(diff.prevCost, currencyCode)} → ${formatMoney(diff.newCost, currencyCode)}`
                                  : formatMoney(diff.newCost, currencyCode)
                                : t('Missing', '없음')}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text type="strong" fontVariantNumeric="tabular-nums">
                              {formatMoney(diff.newPrice, currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              tone={delta === 0 ? 'neutral' : delta < 0 ? 'critical' : 'success'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {delta === 0
                                ? formatMoney(0, currencyCode)
                                : `${delta > 0 ? '+' : ''}${formatMoney(delta, currencyCode)} (${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            {(() => {
                              const omnibusEval = omnibusCheckEnabled
                                ? omnibusByVariantId.get(variant.id)
                                : undefined;
                              return (
                                <div className="product-cell-text">
                                  <s-text
                                    color={omnibusEval?.status === 'violation' ? 'base' : 'subdued'}
                                    tone={omnibusEval?.status === 'violation' ? 'critical' : 'neutral'}
                                    fontVariantNumeric="tabular-nums"
                                  >
                                    {diff.newCompareAt !== null ? (
                                      <span className="strike">
                                        {formatMoney(diff.newCompareAt, currencyCode)}
                                      </span>
                                    ) : (
                                      '—'
                                    )}
                                  </s-text>
                                  {omnibusEval?.status === 'violation' &&
                                    omnibusEval.compliantCompareAtPrice !== null && (
                                      <s-badge tone="critical">
                                        {t(
                                          `Max ${formatMoney(omnibusEval.compliantCompareAtPrice, currencyCode)}`,
                                          `상한 ${formatMoney(omnibusEval.compliantCompareAtPrice, currencyCode)}`,
                                        )}
                                      </s-badge>
                                    )}
                                </div>
                              );
                            })()}
                          </s-table-cell>

                          <s-table-cell>
                            <div className="audit-stack-cell">
                              <s-text
                                tone={isNeg ? 'critical' : isBelowFloor ? 'warning' : 'neutral'}
                                fontVariantNumeric="tabular-nums"
                              >
                                {mAfter !== null ? `${mAfter.toFixed(1)}%` : '—'}
                              </s-text>
                              {rule.includeDiscountStacking && stackedDiscountTotal > 0 && (
                                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                  -{formatMoney(stackedDiscountTotal, currencyCode)}
                                </s-text>
                              )}
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            {diff.guardrail === 'clamped' ? (
                              <s-badge tone="success">{t('Clamped', '하한 보호')}</s-badge>
                            ) : diff.guardrail === 'skipped' ? (
                              <s-badge tone="warning">{t('Skipped', '건너뜀')}</s-badge>
                            ) : diff.newCost === null ? (
                              <s-text color="subdued">{t('No cost', '원가 없음')}</s-text>
                            ) : (
                              <s-text color="subdued">{t('OK', '정상')}</s-text>
                            )}
                          </s-table-cell>

                          <s-table-cell>
                            <s-button
                              variant="tertiary"
                              icon="clock"
                              data-product-history-btn={variant.productId}
                              accessibilityLabel={t(
                                `View price history for ${variant.productTitle}`,
                                `${variant.productTitle} 가격 이력 보기`,
                              )}
                              onClick={() =>
                                setHistoryProduct({
                                  productId: variant.productId,
                                  productTitle: variant.productTitle,
                                  vendor: variant.vendor,
                                  imageUrl: variant.imageUrl,
                                })
                              }
                            />
                          </s-table-cell>
                        </s-table-row>
                      );
                    })}
                  </s-table-body>
                </>
              )}
            </s-table>

            {remainingCount > 0 && (
              <div className="table-footer-bar">
                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                  {t(
                    `Showing ${visiblePreviews.length} of ${sortedPreviews.length} variants`,
                    `${sortedPreviews.length}개 중 ${visiblePreviews.length}개 표시`,
                  )}
                </s-text>
                <s-button
                  variant="secondary"
                  onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                >
                  {t(
                    `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                    `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                  )}
                </s-button>
              </div>
            )}
          </s-section>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={t('Confirm Bulk Price Update', '대량 가격 변경 확인')}
        confirmLabel={t(
          `Apply to ${activeTargets.length} variants`,
          `${activeTargets.length}개 옵션에 적용`,
        )}
        loading={busy}
        warningText={
          omnibusCheckEnabled && omnibusViolationCount > 0
            ? t(
                `EU Omnibus Article 6a: ${omnibusViolationCount} target variant(s) have a proposed compare-at price exceeding their 30-day lowest price.`,
                `EU Omnibus 제6a조: 대상 옵션 중 ${omnibusViolationCount}개의 비교가가 30일 최저가를 초과합니다.`,
              )
            : !marginFloorEnabled
            ? t(
                'Margin floor guardrail is OFF. Prices will be updated even if they fall below unit cost.',
                '마진 하한 가드레일이 꺼져 있습니다. 원가 이하로 가격이 내려가더라도 그대로 반영됩니다.',
              )
            : negativeMarginCount > 0
              ? t(
                  `${negativeMarginCount} target variant(s) will result in a negative margin.`,
                  `대상 옵션 중 ${negativeMarginCount}개에 역마진이 발생합니다.`,
                )
              : missingCostCount > 0
                ? t(
                    `${missingCostCount} target variant(s) have no unit cost and will not be guarded by the margin floor.`,
                    `대상 옵션 중 ${missingCostCount}개는 원가가 없어 마진 하한 보호에서 제외됩니다.`,
                  )
                : undefined
        }
        summaryLines={[
          `${t('Target variants', '적용 대상 옵션')}: ${activeTargets.length.toLocaleString()} (${summarizeFilter(filter, undefined, lang)})`,
          `${t('Price rule', '가격 규칙')}: ${summarizePriceRule(rule, currencyCode, lang)}`,
          `${t('Margin floor', '마진 하한')}: ${
            marginFloorEnabled
              ? `${rule.marginFloorPct}% (${rule.marginFloorMode === 'skip' ? t('Skip SKU', '건너뛰기') : t('Clamp', '하한 고정')})`
              : t('OFF', '꺼짐')
          }`,
          ...(protectedCount > 0
            ? [
                t(
                  `Guardrail impact: ${protectedCount} SKU(s) protected (${formatMoney(profitProtected, currencyCode)}/unit saved)`,
                  `가드레일 보호: ${protectedCount}개 SKU 보호됨 (단위당 ${formatMoney(profitProtected, currencyCode)} 방어)`,
                ),
              ]
            : []),
          ...(limits.maxSnapshotJobs > 1 &&
          companionTagRule &&
          (companionTagRule.op === 'replace'
            ? companionTagRule.replaceFrom.trim().length > 0 &&
              !companionTagRule.replaceFrom.includes(',') &&
              !companionTagRule.replaceTo.includes(',')
            : companionTagRule.tagsInput.split(',').some((tag) => tag.trim().length > 0))
            ? [`${t('Companion tags', '함께 적용할 태그')}: ${summarizeTagRule(companionTagRule, lang)}`]
            : []),
          t(
            'A pre-change snapshot will be recorded automatically for 1-Click Rollback.',
            '1-클릭 복원용 변경 전 스냅샷이 자동으로 저장됩니다.',
          ),
        ]}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          setConfirmOpen(false);
          const validCompanionTagRule =
            limits.maxSnapshotJobs > 1 &&
            companionTagRule &&
            (companionTagRule.op === 'replace'
              ? companionTagRule.replaceFrom.trim().length > 0 &&
                !companionTagRule.replaceFrom.includes(',') &&
                !companionTagRule.replaceTo.includes(',')
              : companionTagRule.tagsInput.split(',').some((tag) => tag.trim().length > 0))
              ? companionTagRule
              : null;
          await onApply(
            jobTitle.trim() || summarizePriceRule(rule, currencyCode, lang),
            activeTargets,
            rule,
            validCompanionTagRule,
            filter,
          );
        }}
      />

      <ProductHistoryModal
        product={historyProduct}
        currencyCode={currencyCode}
        onClose={() => setHistoryProduct(null)}
        onLoadConfig={onLoadJobConfig}
      />
    </s-stack>
  );
}
