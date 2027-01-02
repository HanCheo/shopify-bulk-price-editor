import { useEffect, useMemo, useState } from 'react';
import { translate, useLocale, type UiLocale } from '../lib/i18n';
import {
  computeMarketsMarginLockPreview,
  getDefaultMarketLockPreset,
} from '../lib/marginTools';
import {
  computeMarketPriceSnapshot,
  filterVariants,
  formatMoney,
  getCharmRoundingOptions,
  isZeroDecimalCurrency,
  summarizeMarketPriceRule,
} from '../lib/priceEngine';
import type {
  FilterSpec,
  MarketCatalogInfo,
  MarketPriceRule,
  MarketRoundingMode,
  MarketsMarginLockInput,
  PlanLimits,
  ProductVariant,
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
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  markets: MarketCatalogInfo[];
  currencyCode: string;
  mode: 'live' | 'sandbox';
  limits: PlanLimits;
  busy: boolean;
  onApply: (params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  }) => Promise<void>;
  onApplyMarginLock: (params: {
    input: MarketsMarginLockInput;
    targets: ProductVariant[];
  }) => Promise<void>;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

const DEFAULT_MARKET_RULE: MarketPriceRule = {
  mode: 'apply',
  op: 'decrease_pct',
  value: 10,
  compareAtMode: 'keep',
  compareAtPct: 25,
  rounding: '99',
};

function formatMarketAdjustment(market: MarketCatalogInfo, lang: UiLocale): string {
  const val = market.adjustmentValue ?? 0;
  if (!val) return translate(lang, 'Base rate (+0%)', '기준 환율 (+0%)');
  const sign = market.adjustmentType === 'PERCENTAGE_DECREASE' ? '-' : '+';
  return translate(lang, `Auto ${sign}${val}%`, `자동 ${sign}${val}%`);
}

export function MarketPriceEditorView({
  variants,
  markets,
  currencyCode,
  mode,
  limits,
  busy,
  onApply,
  onApplyMarginLock,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const [editorMode, setEditorMode] = useState<'standard' | 'margin_lock'>('standard');
  const [selectedPriceListId, setSelectedPriceListId] = useState(
    markets[0]?.priceListId ?? '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<MarketPriceRule>(DEFAULT_MARKET_RULE);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const selectedMarket =
    markets.find((m) => m.priceListId === selectedPriceListId) ?? markets[0] ?? null;

  const initialPreset = getDefaultMarketLockPreset(selectedMarket?.currencyCode ?? currencyCode);
  const [lockFxRate, setLockFxRate] = useState(String(initialPreset.fxRate));
  const [lockVatPct, setLockVatPct] = useState(String(initialPreset.vatPct));
  const [lockTaxInclusive, setLockTaxInclusive] = useState(initialPreset.taxInclusive);
  const [lockIntlShipping, setLockIntlShipping] = useState(String(initialPreset.intlShippingCost));
  const [lockFeePct, setLockFeePct] = useState(String(initialPreset.paymentFeePct));
  const [lockFixedFee, setLockFixedFee] = useState(String(initialPreset.fixedFeeLocal));
  const [lockTargetMargin, setLockTargetMargin] = useState(String(initialPreset.targetNetMarginPct));
  const [lockRounding, setLockRounding] = useState<MarketRoundingMode>(initialPreset.rounding);

  useEffect(() => {
    if (!selectedMarket) return;
    const preset = getDefaultMarketLockPreset(selectedMarket.currencyCode);
    setLockFxRate(String(preset.fxRate));
    setLockVatPct(String(preset.vatPct));
    setLockTaxInclusive(preset.taxInclusive);
    setLockIntlShipping(String(preset.intlShippingCost));
    setLockFeePct(String(preset.paymentFeePct));
    setLockFixedFee(String(preset.fixedFeeLocal));
    setLockTargetMargin(String(preset.targetNetMarginPct));
    setLockRounding(preset.rounding);
  }, [selectedMarket?.priceListId]);

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const selectedInFilter = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : []),
    [filtered, selectedIds],
  );
  const activeTargets = selectedInFilter.length > 0 ? selectedInFilter : filtered;

  const lockInput: MarketsMarginLockInput = useMemo(
    () => ({
      marketId: selectedMarket?.id,
      priceListId: selectedMarket?.priceListId,
      currency: selectedMarket?.currencyCode ?? currencyCode,
      fxRate: Number(lockFxRate),
      vatPct: Number(lockVatPct),
      taxInclusive: lockTaxInclusive,
      intlShippingCost: Number(lockIntlShipping),
      paymentFeePct: Number(lockFeePct),
      fixedFeeLocal: Number(lockFixedFee),
      targetNetMarginPct: Number(lockTargetMargin),
      rounding: lockRounding,
      title: jobTitle.trim() || undefined,
    }),
    [
      selectedMarket?.id,
      selectedMarket?.priceListId,
      selectedMarket?.currencyCode,
      currencyCode,
      lockFxRate,
      lockVatPct,
      lockTaxInclusive,
      lockIntlShipping,
      lockFeePct,
      lockFixedFee,
      lockTargetMargin,
      lockRounding,
      jobTitle,
    ],
  );

  const lockPreview = useMemo(() => {
    if (!selectedMarket || editorMode !== 'margin_lock') return null;
    return computeMarketsMarginLockPreview(filtered, lockInput, selectedMarket, currencyCode);
  }, [selectedMarket, editorMode, filtered, lockInput, currencyCode]);

  const lockTargetIds = useMemo(
    () => new Set(activeTargets.map((v) => v.id)),
    [activeTargets],
  );
  const lockableTargetCount = useMemo(() => {
    if (!lockPreview) return 0;
    return lockPreview.items.filter(
      (item) => lockTargetIds.has(item.variantId) && !item.missingCost && item.lockedPrice !== null,
    ).length;
  }, [lockPreview, lockTargetIds]);
  const lockMissingCostTargetCount = useMemo(() => {
    if (!lockPreview) return 0;
    return lockPreview.items.filter(
      (item) => lockTargetIds.has(item.variantId) && item.missingCost,
    ).length;
  }, [lockPreview, lockTargetIds]);

  const { previews, fixedCount, fxUnavailableCount, skippedFxCount } = useMemo(() => {
    if (!selectedMarket) {
      return { previews: [], fixedCount: 0, fxUnavailableCount: 0, skippedFxCount: 0 };
    }
    let fixed = 0;
    let fxMissing = 0;
    let skippedFx = 0;
    const items = filtered.map((variant) => {
      const snapshot = computeMarketPriceSnapshot(variant, selectedMarket, rule, currencyCode);
      const isTarget = selectedIds.size === 0 || selectedIds.has(variant.id);
      if (isTarget) {
        if (snapshot.prevMarketFixed) fixed++;
        if (snapshot.fxUnavailable) fxMissing++;
        if (snapshot.fxUnavailable && snapshot.guardrail === 'skipped') skippedFx++;
      }
      return { variant, snapshot };
    });
    return {
      previews: items,
      fixedCount: fixed,
      fxUnavailableCount: fxMissing,
      skippedFxCount: skippedFx,
    };
  }, [filtered, selectedIds, selectedMarket, rule, currencyCode]);

  const roundingOptions = useMemo(
    () => getCharmRoundingOptions(selectedMarket?.currencyCode ?? currencyCode, lang),
    [selectedMarket?.currencyCode, currencyCode, lang, t],
  );

  if (!selectedMarket) {
    return (
      <s-section accessibilityLabel={t('Shopify Markets status', 'Shopify 마켓 상태')}>
        <s-box padding="large">
          <s-stack direction="block" gap="small-200" alignItems="center">
            <s-icon type="markets" color="subdued" />
            <s-heading>{t('No Shopify Markets found', '설정된 Shopify 마켓이 없습니다')}</s-heading>
            <s-paragraph color="subdued">
              {t(
                'Configure international markets in Shopify Admin to adjust per-market price lists.',
                'Shopify 관리자에서 해외 마켓을 설정하면 마켓별 가격표를 조정할 수 있습니다.',
              )}
            </s-paragraph>
          </s-stack>
        </s-box>
      </s-section>
    );
  }

  const visiblePreviews = previews.slice(0, visibleCount);
  const visibleLockItems = lockPreview ? lockPreview.items.slice(0, visibleCount) : [];
  const totalPreviewCount =
    editorMode === 'margin_lock' ? (lockPreview?.items.length ?? 0) : previews.length;
  const visibleRowCount =
    editorMode === 'margin_lock' ? visibleLockItems.length : visiblePreviews.length;
  const remainingCount = Math.max(0, totalPreviewCount - visibleRowCount);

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

  const isCrossCurrency =
    selectedMarket.currencyCode.toUpperCase() !== currencyCode.toUpperCase();
  const applicableCount =
    rule.mode === 'reset'
      ? activeTargets.length
      : Math.max(0, activeTargets.length - skippedFxCount);
  const marketStep = isZeroDecimalCurrency(selectedMarket.currencyCode) ? 1 : 0.01;
  const summaryText = summarizeMarketPriceRule(
    rule,
    selectedMarket.title,
    selectedMarket.currencyCode,
    lang,
  );

  const selectedVisibleCount = visiblePreviews.filter(({ variant }) =>
    selectedIds.has(variant.id),
  ).length;
  const allVisibleSelected =
    visiblePreviews.length > 0 && selectedVisibleCount === visiblePreviews.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  const canApplyMarginLock = mode === 'sandbox' || limits.allowMarketPrices;
  const lockRoundingOptions: Array<{ value: MarketRoundingMode; label: string }> = [
    { value: 'dot99', label: t('Up to .99 (US/EU/UK)', '.99 올림 (미국/유럽)') },
    { value: 'dot95', label: t('Up to .95', '.95 올림') },
    { value: 'dot00', label: t('Up to whole .00', '정수 .00 올림') },
    { value: 'krw900', label: t('Up to KRW 900 ending', 'KRW 900원 끝자리 올림') },
    { value: 'jpy980', label: t('Up to JPY 980 ending', 'JPY 980엔 끝자리 올림') },
    { value: 'none', label: t('Exact minimum (no charm)', '정확한 최소가 (반올림 없음)') },
  ];

  return (
    <s-stack direction="block" gap="base">
      <div className="table-toolbar-row">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-press-button
            variant="secondary"
            pressed={editorMode === 'standard' || undefined}
            onClick={() => {
              setEditorMode('standard');
              setVisibleCount(PREVIEW_PAGE_SIZE);
            }}
          >
            {t('Standard Market Edit', '일반 마켓 가격 편집')}
          </s-press-button>
          <s-press-button
            variant="secondary"
            pressed={editorMode === 'margin_lock' || undefined}
            onClick={() => {
              setEditorMode('margin_lock');
              setVisibleCount(PREVIEW_PAGE_SIZE);
            }}
          >
            {t('VAT · FX · Shipping Margin Lock', 'VAT · 환율 · 배송비 마진 고정')}
          </s-press-button>
        </s-stack>
      </div>

      {editorMode === 'standard' && !limits.allowMarketPrices && (
        <PolarisBanner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Market Price Editor requires the Scale plan. Preview fixed overrides below or upgrade to apply live.',
              '마켓 가격 편집기는 Scale 플랜에서 적용할 수 있습니다. 아래에서 미리보기를 확인하거나 플랜을 업그레이드하세요.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {editorMode === 'margin_lock' && !canApplyMarginLock && (
        <PolarisBanner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Preview VAT, FX, shipping, and upward psychological rounding on any plan. Upgrade to Scale to apply locked market prices live.',
              '모든 플랜에서 VAT·환율·배송비·올림 심리 가격을 미리볼 수 있습니다. 실제 마켓 적용은 Scale 플랜에서 가능합니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {editorMode === 'margin_lock' && lockPreview?.error && (
        <PolarisBanner tone="critical">
          <s-paragraph>{lockPreview.error}</s-paragraph>
        </PolarisBanner>
      )}

      {editorMode === 'standard' && isCrossCurrency && fxUnavailableCount > 0 && (
        <PolarisBanner tone="warning">
          <s-paragraph>
            {rule.mode === 'apply' && rule.op !== 'fixed'
              ? t(
                  `${skippedFxCount} target variant(s) do not have a fixed ${selectedMarket.currencyCode} price yet. Relative adjustments cannot use ${currencyCode} store prices directly and will be skipped — switch to "Set fixed price (${selectedMarket.currencyCode})" to assign ${selectedMarket.currencyCode} prices safely.`,
                  `대상 옵션 중 ${skippedFxCount}개는 기존 ${selectedMarket.currencyCode} 고정가가 없습니다. 스토어 기준 통화(${currencyCode})를 그대로 계산할 수 없어 정률·정액 변경 시 자동 건너뛰기 됩니다. 안전하게 설정하려면 "고정 가격 지정 (${selectedMarket.currencyCode})"을 선택하세요.`,
                )
              : t(
                  `${fxUnavailableCount} target variant(s) currently follow Shopify's live ${currencyCode} → ${selectedMarket.currencyCode} auto exchange rate.`,
                  `대상 옵션 중 ${fxUnavailableCount}개는 현재 Shopify 자동 환율(${currencyCode} → ${selectedMarket.currencyCode})을 따르고 있습니다.`,
                )}
          </s-paragraph>
        </PolarisBanner>
      )}

      <div className="ink-split">
        <div className="ink-split-panel">
          <s-section
            accessibilityLabel={
              editorMode === 'margin_lock'
                ? t('Market margin lock rules', '마켓 마진 고정 규칙')
                : t('Market price rules', '마켓 가격 규칙')
            }
          >
            <div className="form-stack">
              <s-heading>
                {editorMode === 'margin_lock'
                  ? t('VAT · FX · Shipping Margin Lock', 'VAT · 환율 · 배송비 마진 고정')
                  : t('Market Price Rules', '마켓 가격 규칙')}
              </s-heading>

              <SearchableSelect
                id="market-select"
                label={t('Target market', '대상 마켓')}
                value={selectedMarket.priceListId}
                options={markets.map((m) => ({
                  value: m.priceListId,
                  label: `${m.title} (${m.currencyCode}) · ${formatMarketAdjustment(m, lang)}`,
                  keywords: `${m.title} ${m.currencyCode}`,
                }))}
                onChange={setSelectedPriceListId}
              />

              <PolarisTextField
                id="market-title"
                label={t('Job label (optional)', '작업 이름 (선택)')}
                placeholder={
                  editorMode === 'margin_lock'
                    ? t(
                        `e.g. ${selectedMarket.title} Margin Lock`,
                        `예: ${selectedMarket.title} 마진 고정`,
                      )
                    : t(
                        `e.g. ${selectedMarket.title} Localization`,
                        `예: ${selectedMarket.title} 현지화`,
                      )
                }
                value={jobTitle}
                onChange={setJobTitle}
              />

              {editorMode === 'margin_lock' ? (
                <>
                  <div className="form-grid-2">
                    <PolarisNumberField
                      id="lock-fx"
                      label={t(
                        `FX (${selectedMarket.currencyCode} / 1 ${currencyCode})`,
                        `환율 (${selectedMarket.currencyCode} / 1 ${currencyCode})`,
                      )}
                      min={0.0001}
                      step={0.01}
                      value={lockFxRate}
                      onChange={setLockFxRate}
                    />
                    <PolarisNumberField
                      id="lock-vat"
                      label={t('VAT / Tax (%)', '부가세 / VAT (%)')}
                      min={0}
                      max={99}
                      step={0.5}
                      value={lockVatPct}
                      onChange={setLockVatPct}
                    />
                  </div>

                  <PolarisCheckbox
                    id="lock-tax-inclusive"
                    label={t(
                      'Tax-inclusive market price (VAT included in customer price)',
                      '세금 포함 마켓가 (소비자가에 VAT 포함)',
                    )}
                    checked={lockTaxInclusive}
                    onChange={setLockTaxInclusive}
                  />

                  <div className="form-grid-2">
                    <PolarisNumberField
                      id="lock-shipping"
                      label={t(
                        `Intl. shipping (${selectedMarket.currencyCode})`,
                        `해외 배송비 (${selectedMarket.currencyCode})`,
                      )}
                      min={0}
                      step={marketStep}
                      value={lockIntlShipping}
                      onChange={setLockIntlShipping}
                    />
                    <PolarisNumberField
                      id="lock-target-margin"
                      label={t('Target net margin (%)', '목표 순마진 (%)')}
                      min={0}
                      max={95}
                      step={0.5}
                      value={lockTargetMargin}
                      onChange={setLockTargetMargin}
                    />
                  </div>

                  <div className="form-grid-2">
                    <PolarisNumberField
                      id="lock-fee-pct"
                      label={t('Payment fee (%)', '결제 수수료 (%)')}
                      min={0}
                      max={50}
                      step={0.1}
                      value={lockFeePct}
                      onChange={setLockFeePct}
                    />
                    <PolarisNumberField
                      id="lock-fixed-fee"
                      label={t(
                        `Fixed fee (${selectedMarket.currencyCode})`,
                        `고정 수수료 (${selectedMarket.currencyCode})`,
                      )}
                      min={0}
                      step={marketStep}
                      value={lockFixedFee}
                      onChange={setLockFixedFee}
                    />
                  </div>

                  <PolarisSelect
                    id="lock-rounding"
                    label={t('Upward psychological rounding', '상향 심리 가격 반올림')}
                    value={lockRounding}
                    options={lockRoundingOptions}
                    onChange={(val) => setLockRounding(val as MarketRoundingMode)}
                  />

                  <s-button
                    variant="primary"
                    inlineSize="fill"
                    icon="check"
                    loading={busy || undefined}
                    disabled={
                      (busy ||
                        !canApplyMarginLock ||
                        Boolean(lockPreview?.error) ||
                        lockableTargetCount === 0) ||
                      undefined
                    }
                    onClick={() => setConfirmOpen(true)}
                  >
                    {t(
                      `Lock ${lockableTargetCount} market prices`,
                      `${lockableTargetCount}개 마켓가 고정 적용`,
                    )}
                  </s-button>
                </>
              ) : (
                <>
                  <SearchableSelect
                    id="market-mode"
                    label={t('Action mode', '작업 유형')}
                    value={rule.mode}
                    options={[
                      { value: 'apply', label: t('Set fixed market prices', '마켓 고정 가격 설정') },
                      {
                        value: 'reset',
                        label: t('Reset fixed overrides to auto rate', '고정가 해제 (자동 환율 복원)'),
                      },
                    ]}
                    onChange={(modeVal) => setRule({ ...rule, mode: modeVal as MarketPriceRule['mode'] })}
                  />

              {rule.mode === 'apply' && (
                <>
                  <SearchableSelect
                    id="market-op"
                    label={t('Price operation', '가격 변경 방식')}
                    value={rule.op}
                    options={[
                      { value: 'decrease_pct', label: t('Decrease by %', '정률 인하 (%)') },
                      { value: 'increase_pct', label: t('Increase by %', '정률 인상 (%)') },
                      {
                        value: 'decrease_amt',
                        label: t(
                          `Decrease by ${selectedMarket.currencyCode}`,
                          `${selectedMarket.currencyCode} 정액 인하`,
                        ),
                      },
                      {
                        value: 'increase_amt',
                        label: t(
                          `Increase by ${selectedMarket.currencyCode}`,
                          `${selectedMarket.currencyCode} 정액 인상`,
                        ),
                      },
                      {
                        value: 'fixed',
                        label: t(
                          `Set fixed price (${selectedMarket.currencyCode})`,
                          `고정 가격 지정 (${selectedMarket.currencyCode})`,
                        ),
                      },
                    ]}
                    onChange={(op) => setRule({ ...rule, op: op as MarketPriceRule['op'] })}
                  />

                  <PolarisNumberField
                    id="market-val"
                    label={
                      rule.op.endsWith('_pct')
                        ? t('Percentage (%)', '비율 (%)')
                        : t(
                            `Amount (${selectedMarket.currencyCode})`,
                            `금액 (${selectedMarket.currencyCode})`,
                          )
                    }
                    min={0}
                    step={rule.op.endsWith('_pct') ? 0.1 : marketStep}
                    value={String(rule.value)}
                    onChange={(val) => setRule({ ...rule, value: val === '' ? 0 : Number(val) })}
                  />

                  <SearchableSelect
                    id="market-compare"
                    label={t('Compare-at strike-through', '비교 가격 (취소선)')}
                    value={rule.compareAtMode}
                    options={[
                      { value: 'keep', label: t('Keep existing compare-at', '기존 비교 가격 유지') },
                      {
                        value: 'move_current',
                        label: t(
                          'Move current market price to Compare-at',
                          '현재 마켓 가격을 비교 가격으로 이동',
                        ),
                      },
                      {
                        value: 'add_pct',
                        label: t(
                          'Set Compare-at +X% above new price',
                          '새 가격 기준 +X%로 비교 가격 설정',
                        ),
                      },
                      { value: 'clear', label: t('Clear Compare-at price', '비교 가격 지우기') },
                    ]}
                    onChange={(compareAtMode) =>
                      setRule({
                        ...rule,
                        compareAtMode: compareAtMode as MarketPriceRule['compareAtMode'],
                      })
                    }
                  />

                  {rule.compareAtMode === 'add_pct' && (
                    <PolarisNumberField
                      id="market-compare-pct"
                      label={t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                      min={1}
                      value={String(rule.compareAtPct ?? 25)}
                      onChange={(val) =>
                        setRule({ ...rule, compareAtPct: val === '' ? 0 : Number(val) })
                      }
                    />
                  )}

                  <SearchableSelect
                    id="market-round"
                    label={t('Charm rounding', '끝자리 반올림')}
                    value={rule.rounding}
                    options={roundingOptions}
                    onChange={(rounding) =>
                      setRule({ ...rule, rounding: rounding as MarketPriceRule['rounding'] })
                    }
                  />
                </>
              )}

              <s-button
                variant="primary"
                inlineSize="fill"
                icon={rule.mode === 'reset' ? 'reset' : 'check'}
                loading={busy || undefined}
                disabled={
                  (busy ||
                    !limits.allowMarketPrices ||
                    activeTargets.length === 0 ||
                    (rule.mode === 'apply' && applicableCount === 0)) ||
                  undefined
                }
                onClick={() => setConfirmOpen(true)}
              >
                {rule.mode === 'reset'
                  ? t(
                      `Reset ${activeTargets.length} overrides`,
                      `${activeTargets.length}개 고정가 초기화`,
                    )
                  : t(`Apply to ${applicableCount} variants`, `${applicableCount}개 옵션에 적용`)}
              </s-button>
                </>
              )}
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-section
            padding="none"
            accessibilityLabel={t('Market price preview table', '마켓 가격 미리보기 테이블')}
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

                {editorMode === 'margin_lock' && lockPreview ? (
                  <div className="table-meta-bar">
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {t(
                        `${selectedMarket.title} (${selectedMarket.currencyCode}) · Floor >=${lockTargetMargin}% · FX ${lockFxRate} · VAT ${lockVatPct}% (${lockTaxInclusive ? 'incl.' : 'excl.'})`,
                        `${selectedMarket.title} (${selectedMarket.currencyCode}) · 목표 마진 >=${lockTargetMargin}% · 환율 ${lockFxRate} · VAT ${lockVatPct}% (${lockTaxInclusive ? '포함' : '별도'})`,
                      )}
                    </s-text>
                    <s-badge tone={lockPreview.summary.missingCostCount > 0 ? 'warning' : 'success'}>
                      {t(
                        `${lockableTargetCount} lockable · Avg ${lockPreview.summary.avgNetMarginPct !== null ? `${lockPreview.summary.avgNetMarginPct.toFixed(1)}%` : '—'}`,
                        `적용 가능 ${lockableTargetCount}개 · 평균 순마진 ${lockPreview.summary.avgNetMarginPct !== null ? `${lockPreview.summary.avgNetMarginPct.toFixed(1)}%` : '—'}`,
                      )}
                    </s-badge>
                  </div>
                ) : (
                  <div className="table-meta-bar">
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {summaryText} ·{' '}
                      {t(
                        `${activeTargets.length} target variants`,
                        `대상 옵션 ${activeTargets.length}개`,
                      )}
                    </s-text>
                    <s-badge tone="neutral">
                      {t(
                        `${fixedCount} fixed · ${activeTargets.length - fixedCount} auto-rate`,
                        `고정가 ${fixedCount}개 · 자동 환율 ${activeTargets.length - fixedCount}개`,
                      )}
                    </s-badge>
                  </div>
                )}
              </div>

              {editorMode === 'margin_lock' ? (
                !lockPreview || lockPreview.items.length === 0 ? (
                  <s-table-body>
                    <s-table-row>
                      <s-table-cell>
                        <s-box padding="large">
                          <s-stack direction="block" gap="small-200" alignItems="center">
                            <s-heading>
                              {lockPreview?.error
                                ? t('Adjust margin parameters to preview', '마진 조건을 조정해 주세요')
                                : t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}
                            </s-heading>
                            <s-paragraph color="subdued">
                              {lockPreview?.error
                                ? lockPreview.error
                                : t(
                                    'Clear or widen a filter above to preview locked market prices.',
                                    '위 필터를 초기화하거나 범위를 넓혀 마진 고정 가격을 미리보세요.',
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
                      <s-table-header format="currency">
                        {t('Local COGS', '현지 원가')}
                      </s-table-header>
                      <s-table-header format="currency">
                        {t('Min Price', '최소 기준가')}
                      </s-table-header>
                      <s-table-header format="currency">
                        {t('Locked Price', '고정 마켓가')}
                      </s-table-header>
                      <s-table-header format="currency">
                        {t('Net Profit', '순이익')}
                      </s-table-header>
                      <s-table-header format="numeric">
                        {t('Net Margin', '순마진')}
                      </s-table-header>
                    </s-table-header-row>

                    <s-table-body>
                      {visibleLockItems.map((item) => {
                        const variant = filtered.find((v) => v.id === item.variantId);
                        return (
                          <s-table-row key={item.variantId}>
                            <s-table-cell>
                              <PolarisCheckbox
                                label={t(
                                  `Select ${item.productTitle} ${item.variantTitle}`,
                                  `${item.productTitle} ${item.variantTitle} 선택`,
                                )}
                                labelHidden
                                checked={selectedIds.has(item.variantId)}
                                onChange={(checked) => {
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (checked) next.add(item.variantId);
                                    else next.delete(item.variantId);
                                    return next;
                                  });
                                }}
                              />
                            </s-table-cell>
                            <s-table-cell>
                              <div className="product-cell">
                                <ProductThumb src={variant?.imageUrl} alt={item.productTitle} />
                                <div className="product-cell-text">
                                  <s-text type="strong">{item.productTitle}</s-text>
                                  <s-text color="subdued">
                                    {item.variantTitle}
                                    {item.sku ? ` · ${item.sku}` : ''}
                                  </s-text>
                                </div>
                              </div>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text color={item.missingCost ? 'subdued' : 'base'} fontVariantNumeric="tabular-nums">
                                {item.unitCostLocal !== null
                                  ? formatMoney(item.unitCostLocal, selectedMarket.currencyCode)
                                  : t('No COGS', '원가 없음')}
                              </s-text>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                {item.rawMinPrice !== null
                                  ? formatMoney(item.rawMinPrice, selectedMarket.currencyCode)
                                  : '—'}
                              </s-text>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text type="strong" fontVariantNumeric="tabular-nums">
                                {item.lockedPrice !== null
                                  ? formatMoney(item.lockedPrice, selectedMarket.currencyCode)
                                  : t('Skipped', '건너뜀')}
                              </s-text>
                            </s-table-cell>
                            <s-table-cell>
                              <s-text fontVariantNumeric="tabular-nums">
                                {item.netProfitLocal !== null
                                  ? formatMoney(item.netProfitLocal, selectedMarket.currencyCode)
                                  : '—'}
                              </s-text>
                            </s-table-cell>
                            <s-table-cell>
                              {item.missingCost ? (
                                <s-badge tone="warning">{t('Missing COGS', '원가 필요')}</s-badge>
                              ) : (
                                <s-badge tone={item.meetsTarget ? 'success' : 'critical'}>
                                  {item.netMarginPct !== null ? `${item.netMarginPct.toFixed(1)}%` : '—'}
                                </s-badge>
                              )}
                            </s-table-cell>
                          </s-table-row>
                        );
                      })}
                    </s-table-body>
                  </>
                )
              ) : previews.length === 0 ? (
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
                              'Clear or widen a filter above to preview market prices.',
                              '위 필터를 초기화하거나 범위를 넓혀 마켓 가격을 미리보세요.',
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
                    <s-table-header format="currency">{t('Store Base', '스토어 기준가')}</s-table-header>
                    <s-table-header format="currency">
                      {t('Current Market', '현재 마켓가')}
                    </s-table-header>
                    <s-table-header format="currency">{t('New Market', '변경 마켓가')}</s-table-header>
                    <s-table-header format="numeric">{t('Delta', '변동')}</s-table-header>
                    <s-table-header format="currency">{t('Compare-At', '비교 가격')}</s-table-header>
                    <s-table-header>{t('Pricing Mode', '가격 모드')}</s-table-header>
                  </s-table-header-row>

                  <s-table-body>
                    {visiblePreviews.map(({ variant, snapshot }) => {
                      const fxSkipped = Boolean(
                        snapshot.fxUnavailable && snapshot.guardrail === 'skipped',
                      );
                      const prevAutoFx = Boolean(snapshot.fxUnavailable && !snapshot.prevMarketFixed);
                      const newAutoFx = Boolean(snapshot.fxUnavailable && !snapshot.newMarketFixed);
                      const delta = snapshot.newPrice - snapshot.prevPrice;
                      const deltaPct =
                        snapshot.prevPrice > 0 ? (delta / snapshot.prevPrice) * 100 : 0;
                      const showNumericDelta = !prevAutoFx && !newAutoFx && !fxSkipped;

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
                                </s-text>
                              </div>
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text fontVariantNumeric="tabular-nums">
                              {formatMoney(variant.price, currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              color={prevAutoFx ? 'subdued' : 'base'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {prevAutoFx
                                ? t('Auto FX', '자동 환율')
                                : formatMoney(snapshot.prevPrice, selectedMarket.currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              type={newAutoFx || fxSkipped ? 'generic' : 'strong'}
                              color={newAutoFx || fxSkipped ? 'subdued' : 'base'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {fxSkipped
                                ? t('Skipped', '건너뜀')
                                : newAutoFx
                                  ? t('Auto FX', '자동 환율')
                                  : formatMoney(snapshot.newPrice, selectedMarket.currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              tone={
                                !showNumericDelta || Math.abs(delta) < 0.005
                                  ? 'neutral'
                                  : delta < 0
                                    ? 'critical'
                                    : 'success'
                              }
                              color={!showNumericDelta || Math.abs(delta) < 0.005 ? 'subdued' : 'base'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {!showNumericDelta
                                ? '—'
                                : Math.abs(delta) < 0.005
                                  ? formatMoney(0, selectedMarket.currencyCode)
                                  : `${delta > 0 ? '+' : ''}${formatMoney(delta, selectedMarket.currencyCode)} (${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {snapshot.newCompareAt !== null ? (
                                <span className="strike">
                                  {formatMoney(snapshot.newCompareAt, selectedMarket.currencyCode)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            {fxSkipped ? (
                              <s-badge tone="warning">
                                {t('Skipped (no FX)', '건너뜀 (환율 없음)')}
                              </s-badge>
                            ) : snapshot.newMarketFixed ? (
                              <s-badge tone="success">{t('Fixed', '고정가')}</s-badge>
                            ) : (
                              <s-badge tone="neutral">{t('Auto rate', '자동 환율')}</s-badge>
                            )}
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
                    `Showing ${visibleRowCount} of ${totalPreviewCount} variants`,
                    `${totalPreviewCount}개 중 ${visibleRowCount}개 표시`,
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
        title={
          editorMode === 'margin_lock'
            ? t('Confirm Market Margin Lock', '마켓 마진 고정 적용 확인')
            : rule.mode === 'reset'
              ? t('Confirm Market Price Reset', '마켓 고정가 초기화 확인')
              : t('Confirm Market Price Update', '마켓 가격 변경 확인')
        }
        confirmLabel={
          editorMode === 'margin_lock'
            ? t(
                `Lock ${lockableTargetCount} market prices`,
                `${lockableTargetCount}개 마켓가 고정 적용`,
              )
            : rule.mode === 'reset'
              ? t(
                  `Reset ${activeTargets.length} overrides`,
                  `${activeTargets.length}개 고정가 초기화`,
                )
              : t(`Apply to ${applicableCount} variants`, `${applicableCount}개 옵션에 적용`)
        }
        loading={busy}
        warningText={
          editorMode === 'margin_lock'
            ? lockMissingCostTargetCount > 0
              ? t(
                  `${lockMissingCostTargetCount} variant(s) without unit cost (COGS) will be skipped automatically.`,
                  `원가(COGS)가 없는 ${lockMissingCostTargetCount}개 옵션은 자동으로 건너뛰기 됩니다.`,
                )
              : undefined
            : rule.mode === 'apply' && skippedFxCount > 0
              ? t(
                  `${skippedFxCount} variant(s) without an existing ${selectedMarket.currencyCode} fixed price will be skipped automatically.`,
                  `기존 ${selectedMarket.currencyCode} 고정가가 없는 ${skippedFxCount}개 옵션은 자동으로 건너뛰기 됩니다.`,
                )
              : undefined
        }
        summaryLines={
          editorMode === 'margin_lock'
            ? [
                `${t('Target market', '대상 마켓')}: ${selectedMarket.title} (${selectedMarket.currencyCode})`,
                `${t('Affected variants', '적용 대상 옵션')}: ${lockableTargetCount}`,
                `${t('Target floor', '목표 순마진')}: >=${lockTargetMargin}% · FX ${lockFxRate} · VAT ${lockVatPct}% (${lockTaxInclusive ? t('tax-inclusive', '세금 포함') : t('tax-exclusive', '세금 별도')}) · ${lockRounding}`,
                t(
                  'A pre-change snapshot will be recorded for 1-Click Rollback.',
                  '1-클릭 복원용 변경 전 스냅샷이 자동 저장됩니다.',
                ),
              ]
            : [
                `${t('Target market', '대상 마켓')}: ${selectedMarket.title} (${selectedMarket.currencyCode})`,
                `${t('Affected variants', '적용 대상 옵션')}: ${applicableCount}`,
                `${t('Rule', '규칙')}: ${summaryText}`,
                t(
                  'A pre-change snapshot will be recorded for 1-Click Rollback.',
                  '1-클릭 복원용 변경 전 스냅샷이 자동 저장됩니다.',
                ),
              ]
        }
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          setConfirmOpen(false);
          if (editorMode === 'margin_lock') {
            await onApplyMarginLock({
              input: lockInput,
              targets: activeTargets,
            });
            return;
          }
          await onApply({
            title: jobTitle.trim() || summaryText,
            priceListId: selectedMarket.priceListId,
            targets: activeTargets,
            rule,
          });
        }}
      />
    </s-stack>
  );
}
