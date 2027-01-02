import { useMemo, useState } from 'react';
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Checkbox,
  Divider,
  FormLayout,
  IndexTable,
  InlineGrid,
  InlineStack,
  Select,
  Text,
  TextField,
} from '@shopify/polaris';
import { AlertTriangleIcon, CheckIcon, HashtagIcon, ShieldCheckMarkIcon } from '@shopify/polaris-icons';
import { useLocale } from '../lib/i18n';
import {
  calcMarginPct,
  computePriceChange,
  downloadCsv,
  filterVariants,
  formatMoney,
  getCharmRoundingOptions,
  hasNetCosts,
  isZeroDecimalCurrency,
  summarizeFilter,
  summarizePriceRule,
  summarizeTagRule,
} from '../lib/priceEngine';
import type { ParsedCommand, UserPricePreset } from '../lib/commandParser';
import type { FilterSpec, PlanLimits, PriceRule, ProductVariant, TagRule } from '../types';
import { CommandBar } from './CommandBar';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  shop: string;
  mode: 'live' | 'sandbox';
  variants: ProductVariant[];
  currencyCode: string;
  limits: PlanLimits;
  monthlyVariantCount: number;
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: PriceRule, tagRule?: TagRule | null) => Promise<void>;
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
  paymentFeePct: 0,
  paymentFeeFixed: 0,
  shippingCost: 0,
  unitCostOp: 'keep',
  unitCostValue: 0,
};

export function PriceEditorView({
  shop,
  mode,
  variants,
  currencyCode,
  limits,
  monthlyVariantCount,
  busy,
  onApply,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<PriceRule>(DEFAULT_RULE);
  const [lastMarginFloorPct, setLastMarginFloorPct] = useState(25);
  const [companionTagRule, setCompanionTagRule] = useState<TagRule | null>(null);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [sortBy, setSortBy] = useState<
    'default' | 'price_asc' | 'price_desc' | 'new_price_asc' | 'new_price_desc' | 'margin_asc' | 'margin_desc'
  >('default');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const activeTargets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  const netCosts = useMemo(
    () => ({
      paymentFeePct: rule.paymentFeePct ?? 0,
      paymentFeeFixed: rule.paymentFeeFixed ?? 0,
      shippingCost: rule.shippingCost ?? 0,
    }),
    [rule.paymentFeePct, rule.paymentFeeFixed, rule.shippingCost],
  );
  const netActive = hasNetCosts(netCosts);
  const marginFloorEnabled = rule.marginFloorPct !== null && rule.marginFloorPct > 0;
  const isUsd = currencyCode.toUpperCase() === 'USD';
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';
  const roundingOptions = useMemo(
    () => getCharmRoundingOptions(currencyCode, lang),
    [currencyCode, lang],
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
    const items = filtered.map((v) => {
      const diff = computePriceChange(v, rule, currencyCode);
      const mAfter = calcMarginPct(diff.newPrice, diff.newCost, netCosts);
      return { variant: v, diff, mAfter };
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
  }, [filtered, selectedIds, rule, netCosts, currencyCode]);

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
      `inkbevel-price-preview-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Product',
        'Variant',
        'SKU',
        'Vendor',
        'Currency',
        'Current Price',
        'Unit Cost',
        'New Price',
        'Compare-At',
        'Margin %',
        'Guardrail',
      ],
      targetRows.map(({ variant, diff, mAfter }) => [
        variant.productTitle,
        variant.variantTitle,
        variant.sku,
        variant.vendor,
        currencyCode,
        diff.prevPrice,
        diff.newCost ?? '',
        diff.newPrice,
        diff.newCompareAt ?? '',
        mAfter !== null ? mAfter.toFixed(1) : '',
        diff.guardrail ?? 'ok',
      ]),
    );
  }

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  function handleCommandParsed(parsed: ParsedCommand, rawCommand: string) {
    if (Object.keys(parsed.filter).length > 0) {
      setFilter({ ...EMPTY_FILTER, ...parsed.filter });
      setSelectedIds(new Set());
      setVisibleCount(PREVIEW_PAGE_SIZE);
    }
    if (Object.keys(parsed.rule).length > 0) {
      if (parsed.rule.marginFloorPct && parsed.rule.marginFloorPct > 0) {
        setLastMarginFloorPct(parsed.rule.marginFloorPct);
      }
      setRule((prev) => ({ ...prev, ...parsed.rule }));
    }
    setCompanionTagRule(parsed.tagRule);
    if (!jobTitle) {
      const trimmed = rawCommand.trim();
      let clean = trimmed;
      if (trimmed.length > 60) {
        const slice = trimmed.slice(0, 60);
        const boundary = Math.max(slice.lastIndexOf(','), slice.lastIndexOf(' '));
        clean = boundary >= 30 ? slice.slice(0, boundary) : slice;
      }
      setJobTitle(clean.replace(/[\s,;:/-]+$/, ''));
    }
  }

  function handleApplyPreset(preset: UserPricePreset) {
    setFilter({ ...EMPTY_FILTER, ...preset.filter, tags: [...(preset.filter.tags ?? [])] });
    if (preset.rule.marginFloorPct && preset.rule.marginFloorPct > 0) {
      setLastMarginFloorPct(preset.rule.marginFloorPct);
    }
    setRule({ ...DEFAULT_RULE, ...preset.rule });
    setCompanionTagRule(preset.tagRule ? { ...preset.tagRule } : null);
    setJobTitle(preset.name);
    setSelectedIds(new Set());
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  const currentPresetSummary = useMemo(() => {
    const parts = [summarizePriceRule(rule, currencyCode, lang)];
    const filterText = summarizeFilter(filter, undefined, lang);
    if (filterText && filterText !== 'All catalog variants' && filterText !== '전체 카탈로그 옵션') {
      parts.push(filterText);
    }
    if (companionTagRule) parts.push(summarizeTagRule(companionTagRule, lang));
    return parts.join(' · ');
  }, [rule, currencyCode, filter, companionTagRule, lang]);

  function handleTableSelectionChange(
    selectionType: string,
    isSelecting: boolean,
    selection?: string | [number, number],
  ) {
    if (selectionType === 'all' || selectionType === 'page') {
      setSelectedIds(isSelecting ? new Set(filtered.map((v) => v.id)) : new Set());
      return;
    }
    if (selectionType === 'single' && typeof selection === 'string') {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (isSelecting) next.add(selection);
        else next.delete(selection);
        return next;
      });
      return;
    }
    if ((selectionType === 'multi' || selectionType === 'range') && Array.isArray(selection)) {
      const [start, end] = selection;
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i++) {
          const item = visiblePreviews[i];
          if (!item) continue;
          if (isSelecting) next.add(item.variant.id);
          else next.delete(item.variant.id);
        }
        return next;
      });
    }
  }

  const selectedVisibleCount = visiblePreviews.filter(({ variant }) =>
    selectedIds.has(variant.id),
  ).length;
  const allVisibleSelected =
    visiblePreviews.length > 0 && selectedVisibleCount === visiblePreviews.length;

  return (
    <BlockStack gap="300">
      <div className="admin-surface">
        <CommandBar
          shop={shop}
          mode={mode}
          variants={variants}
          currentFilter={filter}
          currentRule={rule}
          currentTagRule={companionTagRule}
          currentSummary={currentPresetSummary}
          defaultPresetName={jobTitle.trim() || summarizePriceRule(rule, currencyCode, lang)}
          onParseApply={handleCommandParsed}
          onApplyPreset={handleApplyPreset}
        />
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
      </div>

      <div className="ink-split">
        <div className="ink-split-panel">
          <BlockStack gap="300">
            <BlockStack gap="050">
              <Text as="h2" variant="headingMd">
                {t('Price & Margin Rules', '가격 및 마진 규칙')}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                {t('Live preview updates automatically', '변경 미리보기가 실시간으로 반영됩니다')}
              </Text>
            </BlockStack>

              <FormLayout>
                <TextField
                  id="rule-title"
                  label={t('Job label (optional)', '작업 이름 (선택)')}
                  autoComplete="off"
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
                  <TextField
                    id="rule-val"
                    label={rule.op.endsWith('_pct') ? t('Percentage (%)', '비율 (%)') : t('Amount', '금액')}
                    type="number"
                    min={0}
                    step={rule.op.endsWith('_pct') ? 0.1 : amountStep}
                    autoComplete="off"
                    value={String(rule.value)}
                    onChange={(val) => setRule({ ...rule, value: Number(val) })}
                  />
                )}

                <SearchableSelect
                  id="rule-compare"
                  label={t('Compare-at strike-through', '비교 가격 (취소선)')}
                  value={rule.compareAtMode}
                  options={[
                    { value: 'keep', label: t('Keep existing compare-at', '기존 비교 가격 유지') },
                    { value: 'move_current', label: t('Move current price to Compare-at', '현재 가격을 비교 가격으로 이동') },
                    { value: 'add_pct', label: t('Set Compare-at +X% above new price', '새 가격 기준 +X%로 비교 가격 설정') },
                    { value: 'clear', label: t('Clear Compare-at price', '비교 가격 지우기') },
                  ]}
                  onChange={(compareAtMode) =>
                    setRule({ ...rule, compareAtMode: compareAtMode as PriceRule['compareAtMode'] })
                  }
                />

                {rule.compareAtMode === 'add_pct' && (
                  <TextField
                    id="rule-compare-pct"
                    label={t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                    type="number"
                    min={1}
                    autoComplete="off"
                    value={String(rule.compareAtPct)}
                    onChange={(val) => setRule({ ...rule, compareAtPct: Number(val) })}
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

                <Divider />

                <BlockStack gap="200">
                  <Checkbox
                    label={
                      netActive
                        ? t('Margin floor guardrail (min net margin %)', '마진 하한 가드레일 사용 (최소 순마진율 %)')
                        : t('Margin floor guardrail (min margin %)', '마진 하한 가드레일 사용 (최소 마진율 %)')
                    }
                    checked={marginFloorEnabled}
                    onChange={(checked) => {
                      if (checked) {
                        setRule({
                          ...rule,
                          marginFloorPct: lastMarginFloorPct > 0 ? lastMarginFloorPct : 25,
                        });
                      } else {
                        if (rule.marginFloorPct && rule.marginFloorPct > 0) {
                          setLastMarginFloorPct(rule.marginFloorPct);
                        }
                        setRule({ ...rule, marginFloorPct: null });
                      }
                    }}
                  />
                  {marginFloorEnabled && (
                    <InlineGrid columns={2} gap="200">
                      <TextField
                        id="rule-margin-floor"
                        label={t('Min margin %', '최소 마진 %')}
                        labelHidden
                        type="number"
                        min={1}
                        max={95}
                        autoComplete="off"
                        value={String(rule.marginFloorPct ?? '')}
                        onChange={(val) => {
                          const num = Number(val);
                          if (val !== '' && Number.isFinite(num) && num > 0) {
                            setLastMarginFloorPct(num);
                          }
                          setRule({
                            ...rule,
                            marginFloorPct: val === '' ? null : num,
                          });
                        }}
                      />
                      <SearchableSelect
                        ariaLabel={t('Margin floor guardrail mode', '마진 하한 동작 방식')}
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
                    </InlineGrid>
                  )}
                  <Text as="p" variant="bodyXs" tone="subdued">
                    {marginFloorEnabled
                      ? t(
                          'Formula: (Price − Unit Cost − Fee − Shipping) ÷ Price ≥ Floor %. Variants without Shopify unit cost cannot be guarded.',
                          '계산식: (판매가 − 원가 − 수수료 − 배송비) ÷ 판매가 ≥ 하한 %. Shopify 원가가 없는 옵션은 보호되지 않습니다.',
                        )
                      : t(
                          'Guardrail is OFF — price changes apply as configured even if margin drops below cost.',
                          '마진 하한 가드레일이 꺼져 있습니다 — 원가 이하로 내려가도 규칙 그대로 적용됩니다.',
                        )}
                  </Text>

                  <Box
                    padding="300"
                    background="bg-surface-secondary"
                    borderRadius="200"
                    borderWidth="025"
                    borderColor="border"
                  >
                    <BlockStack gap="200">
                      <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                        <Text as="span" variant="bodySm" tone="subdued">
                          {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                        </Text>
                        <InlineStack align="start" gap="150">
                          {isUsd && (
                            <Button
                              size="micro"
                              pressed={rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3}
                              onClick={() =>
                                setRule({
                                  ...rule,
                                  paymentFeePct: 2.9,
                                  paymentFeeFixed: 0.3,
                                })
                              }
                            >
                              {t('Shopify 2.9%+$0.30', 'Shopify 2.9%+$0.30')}
                            </Button>
                          )}
                          {netActive && (
                            <Button
                              size="micro"
                              onClick={() =>
                                setRule({
                                  ...rule,
                                  paymentFeePct: 0,
                                  paymentFeeFixed: 0,
                                  shippingCost: 0,
                                })
                              }
                            >
                              {t('Clear', '초기화')}
                            </Button>
                          )}
                        </InlineStack>
                      </InlineStack>

                      <InlineGrid columns={3} gap="200">
                        <TextField
                          id="rule-fee-pct"
                          label={t('Fee %', '결제 수수료 %')}
                          type="number"
                          min={0}
                          max={95}
                          step={0.1}
                          autoComplete="off"
                          placeholder="0"
                          value={rule.paymentFeePct ? String(rule.paymentFeePct) : ''}
                          onChange={(val) =>
                            setRule({
                              ...rule,
                              paymentFeePct: val === '' ? 0 : Math.max(0, Number(val)),
                            })
                          }
                        />
                        <TextField
                          id="rule-fee-fixed"
                          label={t('Fixed fee', '고정 수수료')}
                          type="number"
                          min={0}
                          step={amountStep}
                          autoComplete="off"
                          placeholder={amountPlaceholder}
                          value={rule.paymentFeeFixed ? String(rule.paymentFeeFixed) : ''}
                          onChange={(val) =>
                            setRule({
                              ...rule,
                              paymentFeeFixed: val === '' ? 0 : Math.max(0, Number(val)),
                            })
                          }
                        />
                        <TextField
                          id="rule-ship-cost"
                          label={t('Shipping', '배송비')}
                          type="number"
                          min={0}
                          step={amountStep}
                          autoComplete="off"
                          placeholder={amountPlaceholder}
                          value={rule.shippingCost ? String(rule.shippingCost) : ''}
                          onChange={(val) =>
                            setRule({
                              ...rule,
                              shippingCost: val === '' ? 0 : Math.max(0, Number(val)),
                            })
                          }
                        />
                      </InlineGrid>

                      {invalidNetFloor && (
                        <Text as="p" variant="bodySm" tone="critical">
                          {t(
                            'Margin % + payment fee % must stay under 99%; affected SKUs are skipped.',
                            '최소 마진 %와 결제 수수료 %의 합은 99% 미만이어야 합니다 (초과 시 건너뜀).',
                          )}
                        </Text>
                      )}
                    </BlockStack>
                  </Box>
                </BlockStack>

                <BlockStack gap="200">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="span" variant="bodyMd">
                      {t('Unit cost update (optional)', '원가 일괄 수정 (선택)')}
                    </Text>
                    {!limits.allowCostEditor && (
                      <Button variant="plain" size="micro" onClick={onOpenPlans}>
                        {t('Scale plan', 'Scale 플랜')}
                      </Button>
                    )}
                  </InlineStack>
                  <InlineGrid columns={rule.unitCostOp !== 'keep' ? 2 : 1} gap="200">
                    <SearchableSelect
                      id="rule-cost-op"
                      ariaLabel={t('Unit cost update', '원가 일괄 수정')}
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
                      <TextField
                        label={t('Unit cost value', '원가 값')}
                        labelHidden
                        type="number"
                        step={rule.unitCostOp === 'adjust_pct' ? 0.1 : amountStep}
                        autoComplete="off"
                        value={String(rule.unitCostValue)}
                        onChange={(val) => setRule({ ...rule, unitCostValue: Number(val) })}
                      />
                    )}
                  </InlineGrid>
                </BlockStack>

                {companionTagRule && (
                  <InlineStack align="space-between" blockAlign="center" gap="200">
                    <Badge tone="success" icon={HashtagIcon}>
                      {`${companionTagRule.op === 'add' ? t('Add tag', '태그 추가') : t('Remove tag', '태그 삭제')}: ${companionTagRule.tagsInput}`}
                    </Badge>
                    <Button size="micro" onClick={() => setCompanionTagRule(null)}>
                      {t('Detach', '해제')}
                    </Button>
                  </InlineStack>
                )}

                {(exceedsJobCap || exceedsMonthlyCap || costEditorBlocked) && (
                  <Banner
                    tone="warning"
                    action={{ content: t('Upgrade plan', '플랜 업그레이드'), onAction: onOpenPlans }}
                  >
                    <p className="tabular">
                      {costEditorBlocked
                        ? t(
                            'Bulk unit cost editing requires the Scale plan. Set Unit cost back to Keep or upgrade.',
                            '원가 일괄 편집은 Scale 플랜에서 사용할 수 있습니다. 원가 항목을 유지로 두거나 플랜을 업그레이드하세요.',
                          )
                        : exceedsJobCap
                          ? t(
                              `Batch of ${activeTargets.length} exceeds your ${limits.maxVariantsPerJob.toLocaleString()}/job limit.`,
                              `선택한 ${activeTargets.length}개 옵션이 플랜 작업당 한도(${limits.maxVariantsPerJob.toLocaleString()}개)를 초과합니다.`,
                            )
                          : t(
                              `Monthly free edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit} edits used). Upgrade to Growth ($9.99/mo) for unlimited monthly edits.`,
                              `월간 무료 수정 한도(${monthlyVariantCount}/${limits.monthlyVariantLimit}회)를 모두 사용했습니다. Growth($9.99/월)로 업그레이드하면 무제한 수정할 수 있습니다.`,
                            )}
                    </p>
                  </Banner>
                )}

                <Button
                  variant="primary"
                  fullWidth
                  icon={CheckIcon}
                  loading={busy}
                  disabled={
                    busy ||
                    activeTargets.length === 0 ||
                    exceedsJobCap ||
                    exceedsMonthlyCap ||
                    costEditorBlocked ||
                    invalidNetFloor
                  }
                  onClick={() => setConfirmOpen(true)}
                >
                  {t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
                </Button>
              </FormLayout>
            </BlockStack>
        </div>

        <div className="ink-split-main">
          <div className="admin-table-bar">
            <BlockStack gap="200">
              <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                <BlockStack gap="050">
                  <Text as="h2" variant="headingSm">
                    {t('Before → After Diff Preview', '변경 전 → 후 미리보기')}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    <span className="tabular">
                      {summarizePriceRule(rule, currencyCode, lang)} ·{' '}
                      {t(`${activeTargets.length} target variants`, `대상 옵션 ${activeTargets.length}개`)}
                    </span>
                  </Text>
                </BlockStack>

                <InlineStack align="start" blockAlign="center" gap="200" wrap>
                  {protectedCount > 0 && (
                    <Badge tone="success" icon={ShieldCheckMarkIcon}>
                      {t(
                        `${protectedCount} SKUs protected · ${formatMoney(profitProtected, currencyCode)}/unit saved`,
                        `${protectedCount}개 SKU 보호됨 · 단위당 ${formatMoney(profitProtected, currencyCode)} 방어`,
                      )}
                    </Badge>
                  )}
                  {negativeMarginCount > 0 && (
                    <Badge tone="critical" icon={AlertTriangleIcon}>
                      {t(`${negativeMarginCount} negative-margin risk`, `역마진 위험 ${negativeMarginCount}건`)}
                    </Badge>
                  )}
                  {sortedPreviews.length > 0 && (
                    <>
                      <Select
                        label={t('Sort preview', '미리보기 정렬')}
                        labelHidden
                        value={sortBy}
                        options={[
                          { value: 'default', label: t('Sort: Default', '정렬: 기본순') },
                          { value: 'price_desc', label: t('Current: High → Low', '현재가: 높은순') },
                          { value: 'price_asc', label: t('Current: Low → High', '현재가: 낮은순') },
                          { value: 'new_price_desc', label: t('New price: High → Low', '변경가: 높은순') },
                          { value: 'new_price_asc', label: t('New price: Low → High', '변경가: 낮은순') },
                          { value: 'margin_asc', label: t('Margin: Lowest first', '마진율: 낮은순') },
                          { value: 'margin_desc', label: t('Margin: Highest first', '마진율: 높은순') },
                        ]}
                        onChange={(val) => setSortBy(val as typeof sortBy)}
                      />
                      <Button size="slim" onClick={handleExportPreviewCsv}>
                        {t('Export CSV', 'CSV 내보내기')}
                      </Button>
                    </>
                  )}
                </InlineStack>
              </InlineStack>

              {marginFloorEnabled && missingCostCount > 0 && (
                <Banner tone="warning">
                  <p>
                    {t(
                      `${missingCostCount} of ${activeTargets.length} target variants have no unit cost in Shopify. Margin floor protection applies only to variants with a unit cost.`,
                      `대상 옵션 ${activeTargets.length}개 중 ${missingCostCount}개에 Shopify 원가(Cost per item)가 입력되어 있지 않아 마진 하한 가드레일이 적용되지 않습니다.`,
                    )}
                  </p>
                </Banner>
              )}
            </BlockStack>
          </div>

            {previews.length === 0 ? (
              <Box padding="600">
                <BlockStack gap="200" inlineAlign="center">
                  <Text as="h3" variant="headingSm">
                    {t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {t(
                      'Clear or widen a filter above to preview price changes.',
                      '위 필터를 초기화하거나 범위를 넓혀 변경 미리보기를 확인하세요.',
                    )}
                  </Text>
                </BlockStack>
              </Box>
            ) : (
              <>
                <IndexTable
                  resourceName={{
                    singular: t('variant', '옵션'),
                    plural: t('variants', '옵션'),
                  }}
                  itemCount={visiblePreviews.length}
                  selectedItemsCount={allVisibleSelected ? 'All' : selectedVisibleCount}
                  onSelectionChange={handleTableSelectionChange}
                  headings={[
                    { title: t('Product / Variant', '상품 / 옵션') },
                    { title: t('Current', '현재가'), alignment: 'end' },
                    { title: t('Unit Cost', '원가'), alignment: 'end' },
                    { title: t('New Price', '변경가'), alignment: 'end' },
                    { title: t('Delta', '변동'), alignment: 'end' },
                    { title: t('Compare-At', '비교 가격'), alignment: 'end' },
                    {
                      title: netActive ? t('Net Margin %', '순마진율 %') : t('Margin %', '마진율 %'),
                      alignment: 'end',
                    },
                    { title: t('Guardrail', '가드레일') },
                  ]}
                >
                  {visiblePreviews.map(({ variant, diff, mAfter }, index) => {
                    const delta = diff.newPrice - diff.prevPrice;
                    const deltaPct = diff.prevPrice > 0 ? (delta / diff.prevPrice) * 100 : 0;
                    const mBefore = calcMarginPct(diff.prevPrice, diff.prevCost, netCosts);
                    const isBelowFloor =
                      rule.marginFloorPct !== null &&
                      mAfter !== null &&
                      mAfter < rule.marginFloorPct;
                    const isNeg = mAfter !== null && mAfter < 0;

                    return (
                      <IndexTable.Row
                        id={variant.id}
                        key={variant.id}
                        position={index}
                        selected={selectedIds.has(variant.id)}
                      >
                        <IndexTable.Cell>
                          <BlockStack gap="050">
                            <Text as="span" variant="bodyMd" fontWeight="semibold">
                              {variant.productTitle}
                            </Text>
                            <Text as="span" variant="bodySm" tone="subdued">
                              {variant.variantTitle}
                              {variant.sku ? (
                                <>
                                  {' · '}
                                  <span className="mono">{variant.sku}</span>
                                </>
                              ) : null}
                              {variant.vendor ? ` · ${variant.vendor}` : ''}
                            </Text>
                          </BlockStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodyMd" alignment="end" numeric>
                            {formatMoney(diff.prevPrice, currencyCode)}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text
                            as="span"
                            variant="bodySm"
                            alignment="end"
                            numeric
                            tone={diff.newCost === null ? 'subdued' : undefined}
                          >
                            {diff.newCost !== null
                              ? diff.prevCost !== diff.newCost && diff.prevCost !== null
                                ? `${formatMoney(diff.prevCost, currencyCode)} → ${formatMoney(diff.newCost, currencyCode)}`
                                : formatMoney(diff.newCost, currencyCode)
                              : t('Missing', '없음')}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodyMd" fontWeight="semibold" alignment="end" numeric>
                            {formatMoney(diff.newPrice, currencyCode)}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text
                            as="span"
                            variant="bodySm"
                            alignment="end"
                            numeric
                            tone={delta === 0 ? 'subdued' : delta < 0 ? 'critical' : 'success'}
                          >
                            {delta === 0
                              ? formatMoney(0, currencyCode)
                              : `${delta > 0 ? '+' : ''}${formatMoney(delta, currencyCode)} (${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodySm" alignment="end" numeric tone="subdued">
                            {diff.newCompareAt !== null ? (
                              <span className="strike">
                                {formatMoney(diff.newCompareAt, currencyCode)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <BlockStack gap="050" inlineAlign="end">
                            {mAfter !== null ? (
                              <Text
                                as="span"
                                variant="bodySm"
                                numeric
                                tone={isNeg ? 'critical' : isBelowFloor ? 'caution' : undefined}
                              >
                                {mBefore !== null ? `${mBefore.toFixed(1)}%` : '—'} →{' '}
                                <strong>{mAfter.toFixed(1)}%</strong>
                              </Text>
                            ) : (
                              <Text as="span" variant="bodySm" tone="subdued">
                                —
                              </Text>
                            )}
                            {diff.newCost !== diff.prevCost && diff.newCost !== null && (
                              <Text as="span" variant="bodyXs" tone="subdued" numeric>
                                {t('Cost', '원가')}{' '}
                                {diff.prevCost !== null
                                  ? formatMoney(diff.prevCost, currencyCode)
                                  : '—'}{' '}
                                → {formatMoney(diff.newCost, currencyCode)}
                              </Text>
                            )}
                          </BlockStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          {diff.guardrail === 'clamped' ? (
                            <Badge tone="success" icon={ShieldCheckMarkIcon}>
                              {t(
                                `Clamped from ${formatMoney(diff.unclampedPrice ?? diff.newPrice, currencyCode)}`,
                                `하한 보호 (${formatMoney(diff.unclampedPrice ?? diff.newPrice, currencyCode)})`,
                              )}
                            </Badge>
                          ) : diff.guardrail === 'skipped' ? (
                            <Badge tone="warning" icon={ShieldCheckMarkIcon}>
                              {t(`Skipped (<${rule.marginFloorPct}%)`, `건너뜀 (<${rule.marginFloorPct}%)`)}
                            </Badge>
                          ) : isNeg ? (
                            <Badge tone="critical">{t('Negative margin', '역마진')}</Badge>
                          ) : mAfter === null ? (
                            <Text as="span" variant="bodySm" tone="subdued">
                              {t('No cost', '원가 없음')}
                            </Text>
                          ) : (
                            <Text as="span" variant="bodySm" tone="subdued">
                              {t('OK', '정상')}
                            </Text>
                          )}
                        </IndexTable.Cell>
                      </IndexTable.Row>
                    );
                  })}
                </IndexTable>

                {remainingCount > 0 && (
                  <>
                    <Divider />
                    <Box padding="300">
                      <InlineStack align="space-between" blockAlign="center">
                        <Text as="span" variant="bodySm" tone="subdued">
                          <span className="tabular">
                            {t(
                              `Showing ${visiblePreviews.length} of ${previews.length} variants`,
                              `${previews.length}개 중 ${visiblePreviews.length}개 표시`,
                            )}
                          </span>
                        </Text>
                        <Button
                          size="slim"
                          onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                        >
                          {t(
                            `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                            `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                          )}
                        </Button>
                      </InlineStack>
                    </Box>
                  </>
                )}
              </>
            )}
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={t('Confirm Bulk Price Update', '대량 가격 변경 확인')}
        confirmLabel={t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
        loading={busy}
        warningText={
          !marginFloorEnabled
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
          `${t('Target variants', '적용 대상 옵션')}: ${activeTargets.length.toLocaleString()}`,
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
          ...(companionTagRule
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
          await onApply(
            jobTitle.trim() || summarizePriceRule(rule, currencyCode, lang),
            activeTargets,
            rule,
            companionTagRule,
          );
        }}
      />
    </BlockStack>
  );
}
