import { useMemo, useState } from 'react';
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Divider,
  FormLayout,
  Icon,
  IndexTable,
  InlineStack,
  Layout,
  Text,
  TextField,
} from '@shopify/polaris';
import { CheckIcon, MarketsIcon, ResetIcon } from '@shopify/polaris-icons';
import { useLocale } from '../lib/i18n';
import {
  computeMarketPriceSnapshot,
  filterVariants,
  formatMoney,
  summarizeMarketPriceRule,
} from '../lib/priceEngine';
import type {
  FilterSpec,
  MarketCatalogInfo,
  MarketPriceRule,
  PlanLimits,
  ProductVariant,
} from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  markets: MarketCatalogInfo[];
  currencyCode: string;
  limits: PlanLimits;
  busy: boolean;
  onApply: (params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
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

function formatMarketAdjustment(market: MarketCatalogInfo): string {
  const val = market.adjustmentValue ?? 0;
  if (!val) return 'Base rate (+0%)';
  const sign = market.adjustmentType === 'PERCENTAGE_DECREASE' ? '-' : '+';
  return `Auto ${sign}${val}%`;
}

export function MarketPriceEditorView({
  variants,
  markets,
  currencyCode,
  limits,
  busy,
  onApply,
  onOpenPlans,
}: Props) {
  const { t } = useLocale();
  const [selectedPriceListId, setSelectedPriceListId] = useState(
    markets[0]?.priceListId ?? '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<MarketPriceRule>(DEFAULT_MARKET_RULE);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);

  const selectedMarket =
    markets.find((m) => m.priceListId === selectedPriceListId) ?? markets[0] ?? null;

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const activeTargets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  const { previews, fixedCount } = useMemo(() => {
    if (!selectedMarket) return { previews: [], fixedCount: 0 };
    let fixed = 0;
    const items = activeTargets.map((variant) => {
      const snapshot = computeMarketPriceSnapshot(variant, selectedMarket, rule);
      if (snapshot.prevMarketFixed) fixed++;
      return { variant, snapshot };
    });
    return { previews: items, fixedCount: fixed };
  }, [activeTargets, selectedMarket, rule]);

  if (!selectedMarket) {
    return (
      <Card>
        <Box padding="600">
          <BlockStack gap="200" inlineAlign="center">
            <Icon source={MarketsIcon} tone="subdued" />
            <Text as="h3" variant="headingSm">
              {t('No Shopify Markets found', '설정된 Shopify 마켓이 없습니다')}
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              {t(
                'Configure international markets in Shopify Admin to adjust per-market price lists.',
                'Shopify 관리자에서 해외 마켓을 설정하면 마켓별 가격표를 조정할 수 있습니다.',
              )}
            </Text>
          </BlockStack>
        </Box>
      </Card>
    );
  }

  const visiblePreviews = previews.slice(0, visibleCount);
  const remainingCount = Math.max(0, previews.length - visiblePreviews.length);

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  const summaryText = summarizeMarketPriceRule(
    rule,
    selectedMarket.title,
    selectedMarket.currencyCode,
  );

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
    <BlockStack gap="400">
      {!limits.allowMarketPrices && (
        <Banner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <p>
            {t(
              'Market Price Editor requires the Scale plan. Preview fixed overrides below or upgrade to apply live.',
              '마켓 가격 편집기는 Scale 플랜에서 적용할 수 있습니다. 아래에서 미리보기를 확인하거나 플랜을 업그레이드하세요.',
            )}
          </p>
        </Banner>
      )}

      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        onChange={handleFilterChange}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <Layout>
        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="400">
              <BlockStack gap="100">
                <Text as="h2" variant="headingMd">
                  {t('Market Price Rules', '마켓 가격 규칙')}
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  {t(
                    'Override or reset fixed prices per Shopify Market',
                    'Shopify 마켓별 고정 가격을 지정하거나 자동 환율로 초기화합니다',
                  )}
                </Text>
              </BlockStack>

              <FormLayout>
                <SearchableSelect
                  id="market-select"
                  label={t('Target market', '대상 마켓')}
                  value={selectedMarket.priceListId}
                  options={markets.map((m) => ({
                    value: m.priceListId,
                    label: `${m.title} (${m.currencyCode}) · ${formatMarketAdjustment(m)}`,
                    keywords: `${m.title} ${m.currencyCode}`,
                  }))}
                  onChange={setSelectedPriceListId}
                />

                <TextField
                  id="market-title"
                  label={t('Job label (optional)', '작업 이름 (선택)')}
                  autoComplete="off"
                  placeholder={t(
                    `e.g. ${selectedMarket.title} Localization`,
                    `예: ${selectedMarket.title} 현지화`,
                  )}
                  value={jobTitle}
                  onChange={setJobTitle}
                />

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
                  onChange={(mode) => setRule({ ...rule, mode: mode as MarketPriceRule['mode'] })}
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

                    <TextField
                      id="market-val"
                      label={
                        rule.op.endsWith('_pct')
                          ? t('Percentage (%)', '비율 (%)')
                          : t(
                              `Amount (${selectedMarket.currencyCode})`,
                              `금액 (${selectedMarket.currencyCode})`,
                            )
                      }
                      type="number"
                      min={0}
                      step={0.01}
                      autoComplete="off"
                      value={String(rule.value)}
                      onChange={(val) => setRule({ ...rule, value: Number(val) })}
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
                      <TextField
                        id="market-compare-pct"
                        label={t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                        type="number"
                        min={1}
                        autoComplete="off"
                        value={String(rule.compareAtPct ?? 25)}
                        onChange={(val) => setRule({ ...rule, compareAtPct: Number(val) })}
                      />
                    )}

                    <SearchableSelect
                      id="market-round"
                      label={t('Charm rounding', '끝자리 반올림')}
                      value={rule.rounding}
                      options={[
                        { value: 'none', label: t('None (exact decimals)', '사용 안 함 (정확한 값)') },
                        { value: '99', label: t('End in .99', '.99 끝자리') },
                        { value: '95', label: t('End in .95', '.95 끝자리') },
                        { value: '00', label: t('Whole unit (.00)', '정수 단위 (.00)') },
                      ]}
                      onChange={(rounding) =>
                        setRule({ ...rule, rounding: rounding as MarketPriceRule['rounding'] })
                      }
                    />
                  </>
                )}

                <Button
                  variant="primary"
                  fullWidth
                  icon={rule.mode === 'reset' ? ResetIcon : CheckIcon}
                  loading={busy}
                  disabled={busy || activeTargets.length === 0}
                  onClick={() =>
                    void onApply({
                      title: jobTitle.trim() || summaryText,
                      priceListId: selectedMarket.priceListId,
                      targets: activeTargets,
                      rule,
                    })
                  }
                >
                  {rule.mode === 'reset'
                    ? t(`Reset ${activeTargets.length} overrides`, `${activeTargets.length}개 고정가 초기화`)
                    : t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
                </Button>
              </FormLayout>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card padding="0">
            <Box padding="400">
              <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                <BlockStack gap="100">
                  <Text as="h2" variant="headingMd">
                    {`${selectedMarket.title} (${selectedMarket.currencyCode}) ${t('Preview', '미리보기')}`}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    <span className="tabular">
                      {summaryText} ·{' '}
                      {t(`${activeTargets.length} target variants`, `대상 옵션 ${activeTargets.length}개`)}
                    </span>
                  </Text>
                </BlockStack>

                <Badge>
                  {t(
                    `${fixedCount} fixed · ${activeTargets.length - fixedCount} auto-rate`,
                    `고정가 ${fixedCount}개 · 자동 환율 ${activeTargets.length - fixedCount}개`,
                  )}
                </Badge>
              </InlineStack>
            </Box>

            <Divider />

            {previews.length === 0 ? (
              <Box padding="600">
                <BlockStack gap="200" inlineAlign="center">
                  <Text as="h3" variant="headingSm">
                    {t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {t(
                      'Clear or widen a filter above to preview market prices.',
                      '위 필터를 초기화하거나 범위를 넓혀 마켓 가격을 미리보세요.',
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
                    { title: t('Store Base', '스토어 기준가'), alignment: 'end' },
                    { title: t('Current Market', '현재 마켓가'), alignment: 'end' },
                    { title: t('New Market', '변경 마켓가'), alignment: 'end' },
                    { title: t('Delta', '변동'), alignment: 'end' },
                    { title: t('Compare-At', '비교 가격'), alignment: 'end' },
                    { title: t('Pricing Mode', '가격 모드') },
                  ]}
                >
                  {visiblePreviews.map(({ variant, snapshot }, index) => {
                    const delta = snapshot.newPrice - snapshot.prevPrice;
                    const deltaPct = snapshot.prevPrice > 0 ? (delta / snapshot.prevPrice) * 100 : 0;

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
                              {variant.variantTitle} · <span className="mono">{variant.sku}</span>
                            </Text>
                          </BlockStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodyMd" alignment="end" numeric>
                            {formatMoney(variant.price, currencyCode)}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodyMd" alignment="end" numeric>
                            {formatMoney(snapshot.prevPrice, selectedMarket.currencyCode)}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodyMd" fontWeight="semibold" alignment="end" numeric>
                            {formatMoney(snapshot.newPrice, selectedMarket.currencyCode)}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text
                            as="span"
                            variant="bodySm"
                            alignment="end"
                            numeric
                            tone={Math.abs(delta) < 0.005 ? 'subdued' : delta < 0 ? 'critical' : 'success'}
                          >
                            {Math.abs(delta) < 0.005
                              ? formatMoney(0, selectedMarket.currencyCode)
                              : `${delta > 0 ? '+' : ''}${formatMoney(delta, selectedMarket.currencyCode)} (${deltaPct > 0 ? '+' : ''}${deltaPct.toFixed(1)}%)`}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <Text as="span" variant="bodySm" alignment="end" numeric tone="subdued">
                            {snapshot.newCompareAt !== null ? (
                              <span className="strike">
                                {formatMoney(snapshot.newCompareAt, selectedMarket.currencyCode)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </Text>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          {snapshot.newMarketFixed ? (
                            <Badge tone="success">{t('Fixed', '고정가')}</Badge>
                          ) : (
                            <Badge>{t('Auto rate', '자동 환율')}</Badge>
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
          </Card>
        </Layout.Section>
      </Layout>
    </BlockStack>
  );
}
