import { useEffect, useMemo, useState } from 'react';
import { useLocale } from '../lib/i18n';
import {
  computeCatalogChange,
  computeInventoryChange,
  filterVariants,
  summarizeCatalogRule,
  summarizeInventoryRule,
} from '../lib/priceEngine';
import { ApiError, fetchInventoryLevels, fetchLocations } from '../lib/storeClient';
import type {
  CatalogRule,
  FilterSpec,
  InventoryRule,
  PlanLimits,
  ProductVariant,
  ShopifyLocation,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisTextField,
  ProductThumb,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  limits: PlanLimits;
  monthlyVariantCount: number;
  busy: boolean;
  onApplyCatalog: (title: string, targets: ProductVariant[], rule: CatalogRule) => Promise<void>;
  onApplyInventory: (params: {
    title: string;
    locationId: string;
    locationName: string;
    targets: ProductVariant[];
    rule: InventoryRule;
    levels?: Record<string, number>;
  }) => Promise<void>;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

const DEFAULT_CATALOG_RULE: CatalogRule = {
  titleOp: 'keep',
  titleValue: '',
  titleFind: '',
  titleReplace: '',
  status: '',
  vendorOp: 'keep',
  vendorValue: '',
  productTypeOp: 'keep',
  productTypeValue: '',
};

const DEFAULT_INVENTORY_RULE: InventoryRule = {
  op: 'increase',
  value: 10,
};

export function CatalogInventoryView({
  variants,
  limits,
  monthlyVariantCount,
  busy,
  onApplyCatalog,
  onApplyInventory,
  onOpenPlans,
}: Props) {
  const { lang, intlLocale, t } = useLocale();
  const [subTab, setSubTab] = useState<'catalog' | 'inventory'>('catalog');

  // Shared filter/selection per sub-tab
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);

  // Catalog state
  const [catalogRule, setCatalogRule] = useState<CatalogRule>(DEFAULT_CATALOG_RULE);
  const [catalogConfirmOpen, setCatalogConfirmOpen] = useState(false);

  // Inventory state
  const [locations, setLocations] = useState<ShopifyLocation[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [missingScope, setMissingScope] = useState<string | null>(null);
  const [locationsError, setLocationsError] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string>('');
  const [locationLevels, setLocationLevels] = useState<Record<string, number> | null>(null);
  const [levelsLoading, setLevelsLoading] = useState(false);
  const [inventoryRule, setInventoryRule] = useState<InventoryRule>(DEFAULT_INVENTORY_RULE);
  const [inventoryValueInput, setInventoryValueInput] = useState<string>('10');
  const [inventoryConfirmOpen, setInventoryConfirmOpen] = useState(false);

  useEffect(() => {
    if (subTab !== 'inventory') return;
    let cancelled = false;
    setLocationsLoading(true);
    setLocationsError(null);
    setMissingScope(null);
    void fetchLocations()
      .then((res) => {
        if (cancelled) return;
        const active = res.locations.filter((l) => l.isActive);
        const list = active.length > 0 ? active : res.locations;
        setLocations(list);
        if (list.length > 0 && !list.some((l) => l.id === locationId)) {
          setLocationId(list[0].id);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403 && err.missingScope) {
          setMissingScope(err.missingScope);
        } else {
          setLocationsError((err as Error).message);
        }
      })
      .finally(() => {
        if (!cancelled) setLocationsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab]);

  useEffect(() => {
    if (subTab !== 'inventory' || !locationId || missingScope) {
      setLocationLevels(null);
      setLevelsLoading(false);
      return;
    }
    let cancelled = false;
    setLocationLevels(null);
    setLevelsLoading(true);
    void fetchInventoryLevels(locationId)
      .then((res) => {
        if (!cancelled) setLocationLevels(res.levels);
      })
      .catch(() => {
        if (!cancelled) setLocationLevels(null);
      })
      .finally(() => {
        if (!cancelled) setLevelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, locationId, variants, missingScope]);

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const selectedInFilter = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : []),
    [filtered, selectedIds],
  );
  const targets = selectedInFilter.length > 0 ? selectedInFilter : filtered;

  // Deduplicated product list for Catalog tab
  const { filteredProducts, variantIdsByProduct } = useMemo(() => {
    const products: ProductVariant[] = [];
    const seen = new Set<string>();
    const byProduct = new Map<string, string[]>();
    for (const v of filtered) {
      const list = byProduct.get(v.productId);
      if (list) list.push(v.id);
      else byProduct.set(v.productId, [v.id]);
      if (!seen.has(v.productId)) {
        seen.add(v.productId);
        products.push(v);
      }
    }
    return { filteredProducts: products, variantIdsByProduct: byProduct };
  }, [filtered]);

  const targetProductCount = useMemo(
    () => new Set(targets.map((v) => v.productId)).size,
    [targets],
  );

  const hasValidCatalogChange = useMemo(() => {
    if (catalogRule.titleOp === 'prefix' || catalogRule.titleOp === 'suffix') {
      if (catalogRule.titleValue.length > 0) return true;
    } else if (catalogRule.titleOp === 'replace') {
      if (catalogRule.titleFind.length > 0) return true;
    }
    if (catalogRule.status) return true;
    if (catalogRule.vendorOp === 'set') return true;
    if (catalogRule.productTypeOp === 'set') return true;
    return false;
  }, [catalogRule]);

  const catalogRuleSummary = summarizeCatalogRule(catalogRule, lang);
  const selectedLocation = locations.find((l) => l.id === locationId) ?? locations[0] ?? null;
  const inventoryRuleSummary = summarizeInventoryRule(
    inventoryRule,
    selectedLocation?.name || t('Location', '위치'),
    lang,
  );

  const exceedsJobCap = limits.maxVariantsPerJob > 0 && targets.length > limits.maxVariantsPerJob;
  const exceedsMonthlyCap =
    limits.monthlyVariantLimit !== null && monthlyVariantCount >= limits.monthlyVariantLimit;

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

  function setProductSelected(productId: string, isSelecting: boolean) {
    const ids = variantIdsByProduct.get(productId) ?? [];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (isSelecting) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function toggleVariantSelected(variantId: string, isSelecting: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (isSelecting) next.add(variantId);
      else next.delete(variantId);
      return next;
    });
  }

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const remainingProducts = Math.max(0, filteredProducts.length - visibleProducts.length);

  const visibleVariants = filtered.slice(0, visibleCount);
  const remainingVariants = Math.max(0, filtered.length - visibleVariants.length);

  const selectedVisibleProducts = visibleProducts.filter((p) => {
    const ids = variantIdsByProduct.get(p.productId) ?? [];
    return ids.length > 0 && ids.every((id) => selectedIds.has(id));
  }).length;
  const allProductsSelected =
    visibleProducts.length > 0 && selectedVisibleProducts === visibleProducts.length;
  const someProductsSelected = selectedVisibleProducts > 0 && !allProductsSelected;

  const selectedVisibleVariants = visibleVariants.filter((v) => selectedIds.has(v.id)).length;
  const allVariantsSelected =
    visibleVariants.length > 0 && selectedVisibleVariants === visibleVariants.length;
  const someVariantsSelected = selectedVisibleVariants > 0 && !allVariantsSelected;

  return (
    <s-stack direction="block" gap="base">
      <s-section accessibilityLabel={t('Catalog and inventory mode switcher', '카탈로그 및 재고 모드 전환')}>
        <div className="table-toolbar-row">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-press-button
                data-catalog-subtab="catalog"
                variant="secondary"
                pressed={subTab === 'catalog' || undefined}
                onClick={() => setSubTab('catalog')}
              >
                {t('Catalog', '카탈로그')}
              </s-press-button>
              <s-press-button
                data-catalog-subtab="inventory"
                variant="secondary"
                pressed={subTab === 'inventory' || undefined}
                onClick={() => setSubTab('inventory')}
              >
                {t('Inventory', '재고 수량')}
              </s-press-button>
            </s-stack>

            <s-text color="subdued">
              {subTab === 'catalog'
                ? t(
                    'Bulk edit product Title, Status, Vendor, and Product Type with 1-Click Rollback',
                    '상품 제목, 상태, 공급업체, 상품 유형을 일괄 편집하고 1-클릭 복원을 기록합니다',
                  )
                : t(
                    'Set, increase, or decrease inventory quantities per Shopify location with 1-Click Rollback',
                    'Shopify 위치별 재고 수량을 설정·증가·감소하고 1-클릭 복원을 기록합니다',
                  )}
            </s-text>
          </s-stack>
        </div>
      </s-section>

      {subTab === 'catalog' ? (
        <div className="ink-split">
          <div className="ink-split-panel">
            <s-section accessibilityLabel={t('Bulk catalog rule', '대량 카탈로그 규칙')}>
              <div className="form-stack">
                <s-heading>{t('Catalog fields', '카탈로그 필드')}</s-heading>

                <SearchableSelect
                  id="catalog-title-op"
                  label={t('Product title', '상품 제목')}
                  value={catalogRule.titleOp}
                  options={[
                    { value: 'keep', label: t('Keep unchanged', '변경 안 함') },
                    { value: 'prefix', label: t('Add prefix', '접두어 추가') },
                    { value: 'suffix', label: t('Add suffix', '접미어 추가') },
                    { value: 'replace', label: t('Find & replace', '찾아 바꾸기') },
                  ]}
                  onChange={(val) =>
                    setCatalogRule({ ...catalogRule, titleOp: val as CatalogRule['titleOp'] })
                  }
                />

                {(catalogRule.titleOp === 'prefix' || catalogRule.titleOp === 'suffix') && (
                  <PolarisTextField
                    id="catalog-title-value"
                    label={
                      catalogRule.titleOp === 'prefix'
                        ? t('Prefix text', '접두어 텍스트')
                        : t('Suffix text', '접미어 텍스트')
                    }
                    placeholder={
                      catalogRule.titleOp === 'prefix' ? '[Sale] ' : ' — Limited Edition'
                    }
                    value={catalogRule.titleValue}
                    onChange={(titleValue) => setCatalogRule({ ...catalogRule, titleValue })}
                  />
                )}

                {catalogRule.titleOp === 'replace' && (
                  <div className="form-grid-2">
                    <PolarisTextField
                      id="catalog-title-find"
                      label={t('Find', '찾을 문자열')}
                      value={catalogRule.titleFind}
                      onChange={(titleFind) => setCatalogRule({ ...catalogRule, titleFind })}
                    />
                    <PolarisTextField
                      id="catalog-title-replace"
                      label={t('Replace with', '바꿀 문자열')}
                      value={catalogRule.titleReplace}
                      onChange={(titleReplace) =>
                        setCatalogRule({ ...catalogRule, titleReplace })
                      }
                    />
                  </div>
                )}

                <SearchableSelect
                  id="catalog-status"
                  label={t('Product status', '상품 상태')}
                  value={catalogRule.status}
                  options={[
                    { value: '', label: t('Keep unchanged', '변경 안 함') },
                    { value: 'ACTIVE', label: t('Active', '활성 (ACTIVE)') },
                    { value: 'DRAFT', label: t('Draft', '임시 저장 (DRAFT)') },
                    { value: 'ARCHIVED', label: t('Archived', '보관됨 (ARCHIVED)') },
                  ]}
                  onChange={(val) =>
                    setCatalogRule({ ...catalogRule, status: val as CatalogRule['status'] })
                  }
                />

                <SearchableSelect
                  id="catalog-vendor-op"
                  label={t('Vendor', '공급업체')}
                  value={catalogRule.vendorOp}
                  options={[
                    { value: 'keep', label: t('Keep unchanged', '변경 안 함') },
                    { value: 'set', label: t('Set vendor', '공급업체 지정') },
                  ]}
                  onChange={(val) =>
                    setCatalogRule({ ...catalogRule, vendorOp: val as CatalogRule['vendorOp'] })
                  }
                />

                {catalogRule.vendorOp === 'set' && (
                  <PolarisTextField
                    id="catalog-vendor-value"
                    label={t('New vendor name', '새 공급업체명')}
                    placeholder="Inkbevel Studio"
                    value={catalogRule.vendorValue}
                    onChange={(vendorValue) => setCatalogRule({ ...catalogRule, vendorValue })}
                  />
                )}

                <SearchableSelect
                  id="catalog-type-op"
                  label={t('Product type', '상품 유형')}
                  value={catalogRule.productTypeOp}
                  options={[
                    { value: 'keep', label: t('Keep unchanged', '변경 안 함') },
                    { value: 'set', label: t('Set product type', '상품 유형 지정') },
                  ]}
                  onChange={(val) =>
                    setCatalogRule({
                      ...catalogRule,
                      productTypeOp: val as CatalogRule['productTypeOp'],
                    })
                  }
                />

                {catalogRule.productTypeOp === 'set' && (
                  <PolarisTextField
                    id="catalog-type-value"
                    label={t('New product type', '새 상품 유형')}
                    placeholder="Outerwear"
                    value={catalogRule.productTypeValue}
                    onChange={(productTypeValue) =>
                      setCatalogRule({ ...catalogRule, productTypeValue })
                    }
                  />
                )}

                {(exceedsJobCap || exceedsMonthlyCap) && (
                  <PolarisBanner
                    tone="warning"
                    action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                  >
                    <s-paragraph>
                      {exceedsJobCap
                        ? t(
                            `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString(intlLocale)} variants per job (${targets.length.toLocaleString(intlLocale)} selected).`,
                            `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString(intlLocale)}개 옵션까지 적용할 수 있습니다 (${targets.length.toLocaleString(intlLocale)}개 선택됨).`,
                          )
                        : t(
                            `Monthly edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit}).`,
                            `월간 수정 한도에 도달했습니다 (${monthlyVariantCount}/${limits.monthlyVariantLimit}).`,
                          )}
                    </s-paragraph>
                  </PolarisBanner>
                )}

                <s-button
                  variant="primary"
                  inlineSize="fill"
                  icon="check"
                  loading={busy || undefined}
                  disabled={
                    (busy ||
                      targets.length === 0 ||
                      !hasValidCatalogChange ||
                      exceedsJobCap ||
                      exceedsMonthlyCap) ||
                    undefined
                  }
                  onClick={() => setCatalogConfirmOpen(true)}
                >
                  {t(
                    `Apply to ${targetProductCount} products`,
                    `${targetProductCount}개 상품에 적용`,
                  )}
                </s-button>
              </div>
            </s-section>
          </div>

          <div className="ink-split-main">
            <s-section
              padding="none"
              accessibilityLabel={t('Bulk catalog preview table', '카탈로그 미리보기 테이블')}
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
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {catalogRuleSummary} ·{' '}
                      {t(
                        `${targetProductCount} target products (${targets.length} variants)`,
                        `대상 상품 ${targetProductCount}개 (옵션 ${targets.length}개)`,
                      )}
                    </s-text>
                  </div>
                </div>

                {filteredProducts.length === 0 ? (
                  <s-table-body>
                    <s-table-row>
                      <s-table-cell>
                        <s-box padding="large">
                          <s-paragraph color="subdued">
                            {t(
                              'No products match the active filter.',
                              '현재 필터 조건에 일치하는 상품이 없습니다.',
                            )}
                          </s-paragraph>
                        </s-box>
                      </s-table-cell>
                    </s-table-row>
                  </s-table-body>
                ) : (
                  <>
                    <s-table-header-row>
                      <s-table-header>
                        <PolarisCheckbox
                          label={t('Select all visible products', '표시된 상품 전체 선택')}
                          labelHidden
                          checked={allProductsSelected}
                          indeterminate={someProductsSelected}
                          onChange={(checked) =>
                            setSelectedIds(
                              checked ? new Set(filtered.map((v) => v.id)) : new Set(),
                            )
                          }
                        />
                      </s-table-header>
                      <s-table-header listSlot="primary">{t('Title', '제목')}</s-table-header>
                      <s-table-header>{t('Status', '상태')}</s-table-header>
                      <s-table-header>{t('Vendor', '공급업체')}</s-table-header>
                      <s-table-header>{t('Product Type', '상품 유형')}</s-table-header>
                    </s-table-header-row>

                    <s-table-body>
                      {visibleProducts.map((p) => {
                        const diff = computeCatalogChange(p, catalogRule);
                        const prodVariantIds = variantIdsByProduct.get(p.productId) ?? [];
                        const isChecked =
                          prodVariantIds.length > 0 &&
                          prodVariantIds.every((id) => selectedIds.has(id));
                        const titleChanged = diff.newTitle !== diff.prevTitle;
                        const statusChanged = diff.newStatus !== diff.prevStatus;
                        const vendorChanged = diff.newVendor !== diff.prevVendor;
                        const typeChanged = diff.newProductType !== diff.prevProductType;

                        return (
                          <s-table-row key={p.productId}>
                            <s-table-cell>
                              <PolarisCheckbox
                                label={t(`Select ${p.productTitle}`, `${p.productTitle} 선택`)}
                                labelHidden
                                checked={isChecked}
                                onChange={(checked) => setProductSelected(p.productId, checked)}
                              />
                            </s-table-cell>

                            <s-table-cell>
                              <div className="product-cell">
                                <ProductThumb src={p.imageUrl} alt={p.productTitle} />
                                <div className="product-cell-text">
                                  {titleChanged ? (
                                    <>
                                      <s-text color="subdued">
                                        <span className="strike">{diff.prevTitle}</span>
                                      </s-text>
                                      <s-text type="strong">{diff.newTitle}</s-text>
                                    </>
                                  ) : (
                                    <s-text type="strong">{p.productTitle}</s-text>
                                  )}
                                </div>
                              </div>
                            </s-table-cell>

                            <s-table-cell>
                              {statusChanged ? (
                                <s-stack direction="inline" gap="small-300" alignItems="center">
                                  <s-badge tone="neutral">{diff.prevStatus}</s-badge>
                                  <s-text color="subdued">→</s-text>
                                  <s-badge tone="success">{diff.newStatus}</s-badge>
                                </s-stack>
                              ) : (
                                <s-badge tone={diff.prevStatus === 'ACTIVE' ? 'success' : 'neutral'}>
                                  {diff.prevStatus}
                                </s-badge>
                              )}
                            </s-table-cell>

                            <s-table-cell>
                              {vendorChanged ? (
                                <s-text>
                                  <span className="strike">{diff.prevVendor || '—'}</span> →{' '}
                                  <strong>{diff.newVendor || '—'}</strong>
                                </s-text>
                              ) : (
                                <s-text color="subdued">{diff.prevVendor || '—'}</s-text>
                              )}
                            </s-table-cell>

                            <s-table-cell>
                              {typeChanged ? (
                                <s-text>
                                  <span className="strike">{diff.prevProductType || '—'}</span> →{' '}
                                  <strong>{diff.newProductType || '—'}</strong>
                                </s-text>
                              ) : (
                                <s-text color="subdued">{diff.prevProductType || '—'}</s-text>
                              )}
                            </s-table-cell>
                          </s-table-row>
                        );
                      })}
                    </s-table-body>
                  </>
                )}
              </s-table>

              {remainingProducts > 0 && (
                <div className="table-footer-bar">
                  <s-text color="subdued" fontVariantNumeric="tabular-nums">
                    {t(
                      `Showing ${visibleProducts.length} of ${filteredProducts.length} products`,
                      `${filteredProducts.length}개 중 ${visibleProducts.length}개 표시`,
                    )}
                  </s-text>
                  <s-button
                    variant="secondary"
                    onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                  >
                    {t(
                      `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingProducts)})`,
                      `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingProducts)})`,
                    )}
                  </s-button>
                </div>
              )}
            </s-section>
          </div>
        </div>
      ) : (
        <div className="ink-split">
          <div className="ink-split-panel">
            <s-section accessibilityLabel={t('Bulk inventory rule', '대량 재고 규칙')}>
              <div className="form-stack">
                <s-heading>{t('Inventory adjustment', '재고 수량 조정')}</s-heading>

                {missingScope && (
                  <PolarisBanner
                    tone="warning"
                    heading={t('Re-authorization required', '권한 재승인 필요')}
                  >
                    <s-paragraph>
                      {t(
                        `This store session does not yet have the "${missingScope}" scope. Once the updated app version is deployed, re-authorize Inkbevel Bulk Editor in Shopify Admin to enable bulk inventory edits. Catalog editing remains available now.`,
                        `현재 스토어 세션에 "${missingScope}" 권한이 아직 승인되지 않았습니다. 새 앱 버전 배포 후 Shopify 관리자에서 권한을 재승인하면 대량 재고 편집을 사용할 수 있습니다. 카탈로그 편집은 지금 바로 사용할 수 있습니다.`,
                      )}
                    </s-paragraph>
                  </PolarisBanner>
                )}

                {locationsError && !missingScope && (
                  <PolarisBanner tone="critical">
                    <s-paragraph>{locationsError}</s-paragraph>
                  </PolarisBanner>
                )}

                {locationsLoading ? (
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-spinner
                      size="base"
                      accessibilityLabel={t('Loading locations', '위치 불러오는 중')}
                    />
                    <s-text color="subdued">
                      {t('Loading store locations…', '스토어 위치를 불러오는 중…')}
                    </s-text>
                  </s-stack>
                ) : (
                  <SearchableSelect
                    id="inventory-location"
                    label={t('Location', '재고 위치')}
                    disabled={Boolean(missingScope) || locations.length === 0}
                    value={locationId}
                    options={locations.map((loc) => ({
                      value: loc.id,
                      label: loc.name,
                    }))}
                    onChange={(nextId) => {
                      if (nextId !== locationId) {
                        setLocationLevels(null);
                        setLevelsLoading(true);
                        setInventoryConfirmOpen(false);
                      }
                      setLocationId(nextId);
                    }}
                  />
                )}

                <SearchableSelect
                  id="inventory-op"
                  label={t('Operation', '조정 방식')}
                  disabled={Boolean(missingScope)}
                  value={inventoryRule.op}
                  options={[
                    { value: 'set', label: t('Set exact quantity', '정확한 수량으로 설정') },
                    { value: 'increase', label: t('Increase by', '수량 증가 (+)') },
                    { value: 'decrease', label: t('Decrease by (floor 0)', '수량 감소 (-, 최소 0)') },
                  ]}
                  onChange={(val) =>
                    setInventoryRule({
                      ...inventoryRule,
                      op: val as InventoryRule['op'],
                    })
                  }
                />

                <PolarisNumberField
                  id="inventory-value"
                  label={t('Quantity', '수량')}
                  min={0}
                  step={1}
                  disabled={Boolean(missingScope)}
                  value={inventoryValueInput}
                  onChange={(val) => {
                    setInventoryValueInput(val);
                    const n = Number(val);
                    setInventoryRule((prev) => ({
                      ...prev,
                      value: Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0,
                    }));
                  }}
                />

                {(exceedsJobCap || exceedsMonthlyCap) && (
                  <PolarisBanner
                    tone="warning"
                    action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                  >
                    <s-paragraph>
                      {exceedsJobCap
                        ? t(
                            `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString(intlLocale)} variants per job (${targets.length.toLocaleString(intlLocale)} selected).`,
                            `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString(intlLocale)}개 옵션까지 적용할 수 있습니다 (${targets.length.toLocaleString(intlLocale)}개 선택됨).`,
                          )
                        : t(
                            `Monthly edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit}).`,
                            `월간 수정 한도에 도달했습니다 (${monthlyVariantCount}/${limits.monthlyVariantLimit}).`,
                          )}
                    </s-paragraph>
                  </PolarisBanner>
                )}

                <s-button
                  variant="primary"
                  inlineSize="fill"
                  icon="check"
                  loading={busy || undefined}
                  disabled={
                    (busy ||
                      locationsLoading ||
                      levelsLoading ||
                      Boolean(missingScope) ||
                      !locationId ||
                      targets.length === 0 ||
                      exceedsJobCap ||
                      exceedsMonthlyCap) ||
                    undefined
                  }
                  onClick={() => setInventoryConfirmOpen(true)}
                >
                  {t(
                    `Apply to ${targets.length.toLocaleString(intlLocale)} variants`,
                    `${targets.length.toLocaleString(intlLocale)}개 옵션에 적용`,
                  )}
                </s-button>
              </div>
            </s-section>
          </div>

          <div className="ink-split-main">
            <s-section
              padding="none"
              accessibilityLabel={t('Bulk inventory preview table', '재고 수량 미리보기 테이블')}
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
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {inventoryRuleSummary} ·{' '}
                      {t(
                        `${targets.length.toLocaleString(intlLocale)} target variants`,
                        `대상 옵션 ${targets.length.toLocaleString(intlLocale)}개`,
                      )}
                    </s-text>
                  </div>
                </div>

                {levelsLoading ? (
                  <s-table-body>
                    <s-table-row>
                      <s-table-cell>
                        <s-box padding="large">
                          <s-stack direction="inline" gap="small" alignItems="center">
                            <s-spinner
                              size="base"
                              accessibilityLabel={t('Loading location inventory', '위치 재고 불러오는 중')}
                            />
                            <s-text color="subdued">
                              {t(
                                'Loading inventory for selected location…',
                                '선택한 위치의 재고를 불러오는 중…',
                              )}
                            </s-text>
                          </s-stack>
                        </s-box>
                      </s-table-cell>
                    </s-table-row>
                  </s-table-body>
                ) : filtered.length === 0 ? (
                  <s-table-body>
                    <s-table-row>
                      <s-table-cell>
                        <s-box padding="large">
                          <s-paragraph color="subdued">
                            {t(
                              'No variants match the active filter.',
                              '현재 필터 조건에 일치하는 옵션이 없습니다.',
                            )}
                          </s-paragraph>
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
                          checked={allVariantsSelected}
                          indeterminate={someVariantsSelected}
                          onChange={(checked) =>
                            setSelectedIds(
                              checked ? new Set(filtered.map((v) => v.id)) : new Set(),
                            )
                          }
                        />
                      </s-table-header>
                      <s-table-header listSlot="primary">
                        {t('Product / Variant', '상품 / 옵션')}
                      </s-table-header>
                      <s-table-header>{t('SKU', 'SKU')}</s-table-header>
                      <s-table-header format="numeric">
                        {t('Current Qty', '현재 재고')}
                      </s-table-header>
                      <s-table-header format="numeric">
                        {t('New Qty', '변경 후 재고')}
                      </s-table-header>
                      <s-table-header>{t('Delta', '변동')}</s-table-header>
                    </s-table-header-row>

                    <s-table-body>
                      {visibleVariants.map((v) => {
                        const currentQty =
                          locationLevels && v.id in locationLevels
                            ? locationLevels[v.id]
                            : (v.inventoryQuantity ?? 0);
                        const diff = computeInventoryChange(
                          v,
                          inventoryRule,
                          locationId || 'pending',
                          selectedLocation?.name || '',
                          currentQty,
                        );
                        const delta = (diff.newInventory ?? 0) - (diff.prevInventory ?? 0);
                        return (
                          <s-table-row key={v.id}>
                            <s-table-cell>
                              <PolarisCheckbox
                                label={t(
                                  `Select ${v.productTitle} ${v.variantTitle}`,
                                  `${v.productTitle} ${v.variantTitle} 선택`,
                                )}
                                labelHidden
                                checked={selectedIds.has(v.id)}
                                onChange={(checked) => toggleVariantSelected(v.id, checked)}
                              />
                            </s-table-cell>

                            <s-table-cell>
                              <div className="product-cell">
                                <ProductThumb src={v.imageUrl} alt={v.productTitle} />
                                <div className="product-cell-text">
                                  <s-text type="strong">{v.productTitle}</s-text>
                                  <s-text color="subdued">{v.variantTitle}</s-text>
                                </div>
                              </div>
                            </s-table-cell>

                            <s-table-cell>
                              <s-text color="subdued">{v.sku || '—'}</s-text>
                            </s-table-cell>

                            <s-table-cell>
                              <s-text fontVariantNumeric="tabular-nums">
                                {diff.prevInventory ?? 0}
                              </s-text>
                            </s-table-cell>

                            <s-table-cell>
                              <s-text type="strong" fontVariantNumeric="tabular-nums">
                                {diff.newInventory ?? 0}
                              </s-text>
                            </s-table-cell>

                            <s-table-cell>
                              <s-badge
                                tone={delta > 0 ? 'success' : delta < 0 ? 'warning' : 'neutral'}
                              >
                                {delta > 0 ? `+${delta}` : String(delta)}
                              </s-badge>
                            </s-table-cell>
                          </s-table-row>
                        );
                      })}
                    </s-table-body>
                  </>
                )}
              </s-table>

              {remainingVariants > 0 && (
                <div className="table-footer-bar">
                  <s-text color="subdued" fontVariantNumeric="tabular-nums">
                    {t(
                      `Showing ${visibleVariants.length} of ${filtered.length} variants`,
                      `${filtered.length}개 중 ${visibleVariants.length}개 표시`,
                    )}
                  </s-text>
                  <s-button
                    variant="secondary"
                    onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                  >
                    {t(
                      `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingVariants)})`,
                      `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingVariants)})`,
                    )}
                  </s-button>
                </div>
              )}
            </s-section>
          </div>
        </div>
      )}

      <ConfirmModal
        id="catalog-apply-confirm-modal"
        open={catalogConfirmOpen}
        title={t('Confirm Bulk Catalog Update', '대량 카탈로그 수정 확인')}
        confirmLabel={t(`Apply to ${targetProductCount} products`, `${targetProductCount}개 상품에 적용`)}
        loading={busy}
        summaryLines={[
          `${t('Target products', '대상 상품')}: ${targetProductCount} (${t(`${targets.length} variants`, `옵션 ${targets.length}개`)})`,
          `${t('Changes', '변경 규칙')}: ${catalogRuleSummary}`,
          t(
            'A pre-change snapshot (title, status, vendor, product type) will be saved for 1-Click Rollback.',
            '제목·상태·공급업체·상품 유형의 변경 전 스냅샷이 1-클릭 복원용으로 자동 저장됩니다.',
          ),
        ]}
        onCancel={() => setCatalogConfirmOpen(false)}
        onConfirm={async () => {
          setCatalogConfirmOpen(false);
          await onApplyCatalog(catalogRuleSummary, targets, catalogRule);
        }}
      />

      <ConfirmModal
        id="inventory-apply-confirm-modal"
        open={inventoryConfirmOpen}
        title={t('Confirm Bulk Inventory Update', '대량 재고 수량 변경 확인')}
        confirmLabel={t(
          `Update ${targets.length.toLocaleString(intlLocale)} variants`,
          `${targets.length.toLocaleString(intlLocale)}개 옵션 재고 수정`,
        )}
        loading={busy}
        summaryLines={[
          `${t('Location', '재고 위치')}: ${selectedLocation?.name ?? locationId}`,
          `${t('Rule', '규칙')}: ${inventoryRuleSummary}`,
          `${t('Target variants', '대상 옵션')}: ${targets.length.toLocaleString(intlLocale)}`,
          t(
            'Exact pre-change quantities at this location will be saved for 1-Click Rollback.',
            '이 위치의 변경 전 재고 수량이 1-클릭 복원용으로 자동 저장됩니다.',
          ),
        ]}
        onCancel={() => setInventoryConfirmOpen(false)}
        onConfirm={async () => {
          setInventoryConfirmOpen(false);
          await onApplyInventory({
            title: inventoryRuleSummary,
            locationId,
            locationName: selectedLocation?.name ?? locationId,
            targets,
            rule: inventoryRule,
            levels: locationLevels ?? undefined,
          });
        }}
      />
    </s-stack>
  );
}
